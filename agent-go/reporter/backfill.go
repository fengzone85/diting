package reporter

import "time"

// 短缓冲上限：覆盖约 5 分钟的失败采样。Agent 仍保持「无状态、不写文件」，
// 进程重启即丢；超过上限按最旧优先淘汰。
const (
	BackfillMaxSamples = 60
	BackfillMaxBytes   = 128 * 1024
	BackfillMaxAge     = 5 * time.Minute
)

// BufferedReport 是一条待补传的失败采样。
type BufferedReport struct {
	TS      int64
	Payload []byte
}

// BackfillBuffer 是仅驻留内存的 FIFO 环形缓冲（非并发安全，调用方为单 goroutine）。
// Payload 由调用方持有且不复用（main 每轮重新 Marshal）。
type BackfillBuffer struct {
	items []BufferedReport
	bytes int
}

// backfillNow 供测试注入假时钟。
var backfillNow = time.Now

func NewBackfillBuffer() *BackfillBuffer {
	return &BackfillBuffer{}
}

// Add 追加采样并按「条数 / 字节 / 时长」三种上限淘汰最旧项。
func (b *BackfillBuffer) Add(ts int64, payload []byte) {
	b.prune()
	b.items = append(b.items, BufferedReport{TS: ts, Payload: payload})
	b.bytes += len(payload)
	for len(b.items) > BackfillMaxSamples || b.bytes > BackfillMaxBytes {
		b.dropOldest()
	}
}

// Peek 返回最旧一条（不删除）。
func (b *BackfillBuffer) Peek() (BufferedReport, bool) {
	b.prune()
	if len(b.items) == 0 {
		return BufferedReport{}, false
	}
	return b.items[0], true
}

// DropOldest 删除最旧一条（补传成功后调用）。
func (b *BackfillBuffer) DropOldest() {
	b.dropOldest()
}

// Len 返回当前可补传条数。
func (b *BackfillBuffer) Len() int {
	b.prune()
	return len(b.items)
}

// Clear 清空缓冲（服务端不支持补传时调用）。
func (b *BackfillBuffer) Clear() {
	b.items = nil
	b.bytes = 0
}

func (b *BackfillBuffer) dropOldest() {
	if len(b.items) == 0 {
		return
	}
	b.bytes -= len(b.items[0].Payload)
	b.items = b.items[1:]
}

func (b *BackfillBuffer) prune() {
	cutoff := backfillNow().Add(-BackfillMaxAge).UnixMilli()
	for len(b.items) > 0 && b.items[0].TS < cutoff {
		b.dropOldest()
	}
}
