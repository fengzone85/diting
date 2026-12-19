package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/fengzone85/diting/agent-go/reporter"
)

func newFlushFixture(t *testing.T, code int) (*backfillState, *reporter.Reporter, *int32) {
	t.Helper()
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.WriteHeader(code)
	}))
	t.Cleanup(srv.Close)
	r := reporter.NewReporter(srv.URL, "agent-1", "tok-1", time.Second, "test")
	s := newBackfillState()
	now := time.Now().UnixMilli()
	s.buf.Add(now, []byte(`{"cpu":1}`))
	s.buf.Add(now+1, []byte(`{"cpu":2}`))
	s.buf.Add(now+2, []byte(`{"cpu":3}`))
	return s, r, &hits
}

func TestBackfillFlushAtMostTwoPerRound(t *testing.T) {
	s, r, hits := newFlushFixture(t, http.StatusOK)
	s.flush(context.Background(), r)
	if got := atomic.LoadInt32(hits); got != 2 {
		t.Fatalf("hits = %d, want 2（每轮最多补 2 条）", got)
	}
	if got := s.buf.Len(); got != 1 {
		t.Fatalf("剩余缓冲 = %d, want 1", got)
	}
	if s.disabled {
		t.Fatal("200 不应停用补传")
	}
}

func TestBackfillFlushUnsupportedDisables(t *testing.T) {
	s, r, _ := newFlushFixture(t, http.StatusBadRequest)
	s.flush(context.Background(), r)
	if !s.disabled {
		t.Fatal("400 应停用补传")
	}
	if s.buf.Len() != 0 {
		t.Fatalf("400 后缓冲应清空，实际 %d", s.buf.Len())
	}
}

func TestBackfillFlushNetworkErrorKeepsBuffer(t *testing.T) {
	s, r, _ := newFlushFixture(t, http.StatusInternalServerError)
	s.flush(context.Background(), r)
	if s.disabled {
		t.Fatal("5xx 不应停用补传")
	}
	if s.buf.Len() != 3 {
		t.Fatalf("失败后缓冲应保留 3 条，实际 %d", s.buf.Len())
	}
}
