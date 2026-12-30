package buffer

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

const DefaultMaxEvents = 5000

type BufferedEvent struct {
	Type      string `json:"type"`
	Timestamp int64  `json:"timestamp"`
	Data      any    `json:"data"`
}

type OfflineBuffer struct {
	mu        sync.Mutex
	path      string
	maxEvents int
}

func New(path string, maxEvents int) *OfflineBuffer {
	if maxEvents <= 0 {
		maxEvents = DefaultMaxEvents
	}
	return &OfflineBuffer{
		path:      path,
		maxEvents: maxEvents,
	}
}

func (b *OfflineBuffer) Append(ev BufferedEvent) error {
	b.mu.Lock()
	defer b.mu.Unlock()

	if err := os.MkdirAll(filepath.Dir(b.path), 0o755); err != nil {
		return err
	}

	raw, err := json.Marshal(ev)
	if err != nil {
		return err
	}

	f, err := os.OpenFile(b.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(append(raw, '\n'))
	closeErr := f.Close()
	if writeErr != nil {
		return writeErr
	}
	if closeErr != nil {
		return closeErr
	}

	// Enforce max buffer cap so disk usage stays bounded
	lines, err := b.readAllLinesLocked()
	if err == nil && len(lines) > b.maxEvents {
		trimmed := lines[len(lines)-b.maxEvents:]
		_ = b.writeAllLinesLocked(trimmed)
	}
	return nil
}

func (b *OfflineBuffer) PeekBatch(limit int) ([]BufferedEvent, error) {
	b.mu.Lock()
	defer b.mu.Unlock()

	if limit <= 0 {
		limit = 50
	}
	lines, err := b.readAllLinesLocked()
	if err != nil {
		return nil, err
	}
	if len(lines) == 0 {
		return nil, nil
	}

	var events []BufferedEvent
	for _, line := range lines {
		var ev BufferedEvent
		if err := json.Unmarshal([]byte(line), &ev); err != nil {
			continue
		}
		events = append(events, ev)
		if len(events) >= limit {
			break
		}
	}
	return events, nil
}

func (b *OfflineBuffer) AckBatch(count int) error {
	b.mu.Lock()
	defer b.mu.Unlock()

	if count <= 0 {
		return nil
	}
	lines, err := b.readAllLinesLocked()
	if err != nil {
		return err
	}
	if count >= len(lines) {
		_ = os.Remove(b.path)
		return nil
	}
	return b.writeAllLinesLocked(lines[count:])
}

func (b *OfflineBuffer) Len() int {
	b.mu.Lock()
	defer b.mu.Unlock()

	lines, err := b.readAllLinesLocked()
	if err != nil {
		return 0
	}
	return len(lines)
}

func (b *OfflineBuffer) readAllLinesLocked() ([]string, error) {
	f, err := os.Open(b.path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	defer f.Close()

	var lines []string
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		if line != "" {
			lines = append(lines, line)
		}
	}
	return lines, scanner.Err()
}

func (b *OfflineBuffer) writeAllLinesLocked(lines []string) error {
	if err := os.MkdirAll(filepath.Dir(b.path), 0o755); err != nil {
		return err
	}
	tmpPath := b.path + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	for _, line := range lines {
		if _, err := f.WriteString(line + "\n"); err != nil {
			_ = f.Close()
			_ = os.Remove(tmpPath)
			return err
		}
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, b.path)
}
