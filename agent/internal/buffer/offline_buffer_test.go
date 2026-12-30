package buffer

import (
	"path/filepath"
	"testing"
)

func TestOfflineBufferRoundTrip(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "buf.jsonl")
	buf := New(path, 4)

	if buf.Len() != 0 {
		t.Fatalf("expected empty buffer, got %d", buf.Len())
	}

	// Append 5 items; cap is 4 so oldest (ev1) must be trimmed
	for i := 1; i <= 5; i++ {
		err := buf.Append(BufferedEvent{
			Type:      "git_activity",
			Timestamp: int64(i * 1000),
			Data:      map[string]any{"seq": i},
		})
		if err != nil {
			t.Fatalf("append failed: %v", err)
		}
	}

	if buf.Len() != 4 {
		t.Fatalf("expected capped len 4, got %d", buf.Len())
	}

	batch, err := buf.PeekBatch(2)
	if err != nil {
		t.Fatalf("peek failed: %v", err)
	}
	if len(batch) != 2 || batch[0].Timestamp != 2000 || batch[1].Timestamp != 3000 {
		t.Fatalf("unexpected peek batch: %+v", batch)
	}

	if err := buf.AckBatch(2); err != nil {
		t.Fatalf("ack failed: %v", err)
	}
	if buf.Len() != 2 {
		t.Fatalf("expected len 2 after ack, got %d", buf.Len())
	}

	rest, err := buf.PeekBatch(10)
	if err != nil {
		t.Fatalf("peek rest failed: %v", err)
	}
	if len(rest) != 2 || rest[0].Timestamp != 4000 || rest[1].Timestamp != 5000 {
		t.Fatalf("unexpected rest batch: %+v", rest)
	}

	if err := buf.AckBatch(2); err != nil {
		t.Fatalf("ack all failed: %v", err)
	}
	if buf.Len() != 0 {
		t.Fatalf("expected empty buffer after ack all, got %d", buf.Len())
	}
}
