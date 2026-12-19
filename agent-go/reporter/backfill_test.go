package reporter

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"
)

func withBackfillClock(t *testing.T, at time.Time) {
	t.Helper()
	old := backfillNow
	backfillNow = func() time.Time { return at }
	t.Cleanup(func() { backfillNow = old })
}

func TestBackfillBufferFIFOAndSampleLimit(t *testing.T) {
	now := time.Unix(1700000000, 0)
	withBackfillClock(t, now)

	b := NewBackfillBuffer()
	for i := 0; i < BackfillMaxSamples+5; i++ {
		b.Add(now.UnixMilli()+int64(i), []byte("x"))
	}
	if got := b.Len(); got != BackfillMaxSamples {
		t.Fatalf("Len() = %d, want %d", got, BackfillMaxSamples)
	}
	item, ok := b.Peek()
	if !ok {
		t.Fatal("Peek() = false, want oldest sample")
	}
	// 超出上限 5 条后，最旧应前移 5 个 ts。
	wantTS := now.UnixMilli() + 5
	if item.TS != wantTS {
		t.Fatalf("oldest TS = %d, want %d", item.TS, wantTS)
	}
}

func TestBackfillBufferByteLimit(t *testing.T) {
	now := time.Unix(1700000000, 0)
	withBackfillClock(t, now)

	b := NewBackfillBuffer()
	big := make([]byte, BackfillMaxBytes/2+1024)
	b.Add(now.UnixMilli(), big)
	b.Add(now.UnixMilli()+1, big)
	if got := b.Len(); got != 1 {
		t.Fatalf("Len() = %d, want 1（字节超限应淘汰最旧）", got)
	}
	item, _ := b.Peek()
	if item.TS != now.UnixMilli()+1 {
		t.Fatalf("保留的应是最新一条，got TS=%d", item.TS)
	}
}

func TestBackfillBufferAgePrune(t *testing.T) {
	start := time.Unix(1700000000, 0)
	withBackfillClock(t, start)

	b := NewBackfillBuffer()
	b.Add(start.UnixMilli(), []byte("x"))
	if got := b.Len(); got != 1 {
		t.Fatalf("Len() = %d, want 1", got)
	}

	withBackfillClock(t, start.Add(BackfillMaxAge+time.Second))
	if got := b.Len(); got != 0 {
		t.Fatalf("过期后 Len() = %d, want 0", got)
	}
}

func TestBackfillBufferDropOldest(t *testing.T) {
	now := time.Unix(1700000000, 0)
	withBackfillClock(t, now)

	b := NewBackfillBuffer()
	b.Add(now.UnixMilli(), []byte("a"))
	b.Add(now.UnixMilli()+1, []byte("b"))
	b.DropOldest()
	item, ok := b.Peek()
	if !ok || item.TS != now.UnixMilli()+1 {
		t.Fatalf("DropOldest 后 Peek() = %+v, %v", item, ok)
	}
	b.Clear()
	if b.Len() != 0 {
		t.Fatalf("Clear 后 Len() = %d, want 0", b.Len())
	}
}

func TestReportBackfillEnvelope(t *testing.T) {
	var got struct {
		Backfill struct {
			TS     int64           `json:"ts"`
			Sample json.RawMessage `json:"sample"`
		} `json:"backfill"`
	}
	r, hits := newTestReporter(t, time.Millisecond, func(w http.ResponseWriter, req *http.Request) {
		if err := json.NewDecoder(req.Body).Decode(&got); err != nil {
			t.Errorf("decode body: %v", err)
		}
		w.WriteHeader(http.StatusOK)
	})

	ts := time.Now().UnixMilli()
	if err := r.ReportBackfill(context.Background(), ts, []byte(`{"cpu":12.5}`)); err != nil {
		t.Fatalf("ReportBackfill() = %v, want nil", err)
	}
	if *hits != 1 {
		t.Fatalf("hits = %d, want 1", *hits)
	}
	if got.Backfill.TS != ts {
		t.Errorf("ts = %d, want %d", got.Backfill.TS, ts)
	}
	if string(got.Backfill.Sample) != `{"cpu":12.5}` {
		t.Errorf("sample = %s", got.Backfill.Sample)
	}
}

func TestReportBackfillUnsupported(t *testing.T) {
	r, _ := newTestReporter(t, time.Millisecond, func(w http.ResponseWriter, req *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
	})
	err := r.ReportBackfill(context.Background(), time.Now().UnixMilli(), []byte(`{}`))
	if !errors.Is(err, ErrBackfillUnsupported) {
		t.Fatalf("ReportBackfill() = %v, want ErrBackfillUnsupported", err)
	}
}

func TestReportBackfillAuthRejected(t *testing.T) {
	r, hits := newTestReporter(t, time.Millisecond, func(w http.ResponseWriter, req *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})
	err := r.ReportBackfill(context.Background(), time.Now().UnixMilli(), []byte(`{}`))
	if !errors.Is(err, errAuthRejected) {
		t.Fatalf("ReportBackfill() = %v, want errAuthRejected", err)
	}
	if *hits != 1 {
		t.Fatalf("hits = %d, want 1（补传不重试）", *hits)
	}
}
