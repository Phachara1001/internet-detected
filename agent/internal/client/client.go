package client

import (
	"context"
	"encoding/json"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"contest-agent/internal/buffer"
	"contest-agent/internal/config"
	"contest-agent/internal/discovery"
	"contest-agent/internal/identity"
	"contest-agent/internal/monitor"

	"github.com/gorilla/websocket"
)

type wsMessage struct {
	Type      string `json:"type"`
	Timestamp int64  `json:"timestamp"`
	Data      any    `json:"data"`
}

type rawIncoming struct {
	Type      string          `json:"type"`
	Timestamp int64           `json:"timestamp"`
	Data      json.RawMessage `json:"data"`
}

type registeredData struct {
	MachineID int    `json:"machine_id"`
	Role      string `json:"role"`
	CustomName string `json:"custom_name"`
	CompetitionNetwork *struct {
		IP string `json:"ip"`
	} `json:"competition_network"`
	Config *struct {
		HeartbeatIntervalMs    int `json:"heartbeat_interval_ms"`
		ScreenshotIntervalMs   int `json:"screenshot_interval_ms"`
		NetworkCheckIntervalMs int `json:"network_check_interval_ms"`
	} `json:"config"`
}

type liveViewData struct {
	Enabled bool `json:"enabled"`
	FPS     int  `json:"fps"`
}

type syncAckData struct {
	Count int `json:"count"`
}

type Agent struct {
	cfg      config.Config
	buf      *buffer.OfflineBuffer
	netWatch *monitor.NetworkWatcher
	gitWatch *monitor.GitWatcher
	traffic  *monitor.TrafficMonitor

	mu              sync.RWMutex
	conn            *websocket.Conn
	writeMu         sync.Mutex
	connected       bool
	blocked         bool
	identity        identity.MachineIdentity
	pendingSyncSize int
	syncInFlight    bool

	heartbeatMs  atomic.Int64
	screenshotMs atomic.Int64
	netCheckMs   atomic.Int64
	liveEnabled  atomic.Bool
	liveFPS      atomic.Int32
	liveWakeCh   chan struct{}

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

func New(cfg config.Config) *Agent {
	ctx, cancel := context.WithCancel(context.Background())
	a := &Agent{
		cfg:        cfg,
		buf:        buffer.New(cfg.BufferPath, buffer.DefaultMaxEvents),
		netWatch:   monitor.NewNetworkWatcher(),
		gitWatch:   monitor.NewGitWatcher(),
		traffic:    monitor.NewTrafficMonitor(),
		liveWakeCh: make(chan struct{}, 1),
		ctx:        ctx,
		cancel:     cancel,
	}
	a.heartbeatMs.Store(int64(cfg.HeartbeatIntervalMs))
	a.screenshotMs.Store(int64(cfg.ScreenshotIntervalMs))
	a.netCheckMs.Store(int64(cfg.NetworkCheckIntervalMs))
	a.liveFPS.Store(2)
	return a
}

func (a *Agent) Run() {
	// Capture initial identity & baseline network snapshot immediately
	a.identity = identity.Collect(a.cfg.MasterURL)
	a.netWatch.SetBaseline(a.identity.IPAddress)
	log.Printf("[agent] starting host=%s ip=%s mac=%s uuid=%s",
		a.identity.Hostname, a.identity.IPAddress, a.identity.MACAddress, a.identity.MachineUUID)

	// Start independent monitoring loops (buffer locally when offline)
	a.wg.Add(5)
	go a.heartbeatLoop()
	go a.screenshotLoop()
	go a.networkLoop()
	go a.gitLoop()
	go a.trafficLoop()

	// WebSocket connection loop with auto-reconnect
	a.connectLoop()

	a.wg.Wait()
	log.Println("[agent] stopped cleanly")
}

func (a *Agent) Stop(reason, detail string) {
	log.Printf("[agent] stopping (%s): %s", reason, detail)
	// Best-effort disconnect_event before cancelling context
	a.sendDisconnectBestEffort(reason, detail)
	a.cancel()
	a.closeCurrentConn()
}

func (a *Agent) sendDisconnectBestEffort(reason, detail string) {
	a.mu.RLock()
	conn := a.conn
	connected := a.connected
	a.mu.RUnlock()

	if !connected || conn == nil {
		return
	}
	a.writeMu.Lock()
	defer a.writeMu.Unlock()
	_ = conn.SetWriteDeadline(time.Now().Add(800 * time.Millisecond))
	_ = conn.WriteJSON(wsMessage{
		Type:      "disconnect_event",
		Timestamp: time.Now().UnixMilli(),
		Data: map[string]string{
			"reason": reason,
			"detail": detail,
		},
	})
	_ = conn.WriteControl(
		websocket.CloseMessage,
		websocket.FormatCloseMessage(websocket.CloseNormalClosure, reason),
		time.Now().Add(300*time.Millisecond),
	)
}

func (a *Agent) closeCurrentConn() {
	a.mu.Lock()
	conn := a.conn
	a.conn = nil
	a.connected = false
	a.syncInFlight = false
	a.mu.Unlock()

	if conn != nil {
		_ = conn.Close()
	}
}

func (a *Agent) resolveMasterURL() string {
	if a.cfg.MasterURL != "" {
		return a.cfg.MasterURL
	}
	url, err := discovery.DiscoverMaster(a.cfg.DiscoveryPort, 2500*time.Millisecond)
	if err != nil {
		return ""
	}
	log.Printf("[agent] discovered master at %s", url)
	return url
}

func (a *Agent) connectLoop() {
	backoff := 2 * time.Second
	for {
		select {
		case <-a.ctx.Done():
			return
		default:
		}

		masterURL := a.resolveMasterURL()
		if masterURL == "" {
			log.Printf("[agent] waiting to discover master on UDP :%d...", a.cfg.DiscoveryPort)
			if !a.sleepCtx(3 * time.Second) {
				return
			}
			continue
		}

		// Refresh identity with resolved master subnet
		a.identity = identity.Collect(masterURL)

		dialer := websocket.Dialer{
			HandshakeTimeout: 5 * time.Second,
		}
		conn, _, err := dialer.DialContext(a.ctx, masterURL, nil)
		if err != nil {
			log.Printf("[agent] connect failed (%s): %v", masterURL, err)
			if !a.sleepCtx(backoff) {
				return
			}
			if backoff < 10*time.Second {
				backoff += time.Second
			}
			continue
		}

		backoff = 2 * time.Second
		a.mu.Lock()
		a.conn = conn
		a.connected = true
		a.blocked = false
		a.syncInFlight = false
		a.mu.Unlock()

		winTitle, _ := monitor.GetActiveWindow()
		_ = a.sendJSON(wsMessage{
			Type:      "register",
			Timestamp: time.Now().UnixMilli(),
			Data: map[string]string{
				"mac_address":   a.identity.MACAddress,
				"machine_uuid":  a.identity.MachineUUID,
				"hostname":      a.identity.Hostname,
				"ip_address":    a.identity.IPAddress,
				"active_window": winTitle,
			},
		})
		log.Printf("[agent] connected to %s", masterURL)

		a.readLoop(conn)
		a.closeCurrentConn()

		a.mu.RLock()
		wasBlocked := a.blocked
		a.mu.RUnlock()

		waitDur := 2 * time.Second
		if wasBlocked {
			log.Println("[agent] machine is blocked by administrator; retrying in 15s")
			waitDur = 15 * time.Second
		}
		if !a.sleepCtx(waitDur) {
			return
		}
	}
}

func (a *Agent) readLoop(conn *websocket.Conn) {
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			if a.ctx.Err() == nil {
				log.Printf("[agent] connection closed: %v", err)
			}
			return
		}

		var incoming rawIncoming
		if err := json.Unmarshal(raw, &incoming); err != nil {
			continue
		}

		switch incoming.Type {
		case "registered":
			var d registeredData
			if err := json.Unmarshal(incoming.Data, &d); err == nil {
				log.Printf("[agent] registered id=%d role=%s name=%q", d.MachineID, d.Role, d.CustomName)
				if d.Config != nil {
					if d.Config.HeartbeatIntervalMs >= 500 {
						a.heartbeatMs.Store(int64(d.Config.HeartbeatIntervalMs))
					}
					if d.Config.ScreenshotIntervalMs >= 1000 {
						a.screenshotMs.Store(int64(d.Config.ScreenshotIntervalMs))
					}
					if d.Config.NetworkCheckIntervalMs >= 1000 {
						a.netCheckMs.Store(int64(d.Config.NetworkCheckIntervalMs))
					}
				}
				a.netWatch.SetBaseline(a.identity.IPAddress)
			}
			go a.flushOfflineBuffer()

		case "live_view":
			var d liveViewData
			if err := json.Unmarshal(incoming.Data, &d); err == nil {
				a.liveEnabled.Store(d.Enabled)
				fps := d.FPS
				if fps < 1 {
					fps = 1
				}
				if fps > 2 {
					fps = 2
				}
				a.liveFPS.Store(int32(fps))
				log.Printf("[agent] live_view enabled=%v fps=%d", d.Enabled, fps)
				select {
				case a.liveWakeCh <- struct{}{}:
				default:
				}
			}

		case "sync_ack":
			var d syncAckData
			_ = json.Unmarshal(incoming.Data, &d)
			a.mu.Lock()
			ackCount := a.pendingSyncSize
			a.pendingSyncSize = 0
			a.syncInFlight = false
			a.mu.Unlock()
			if ackCount > 0 {
				if err := a.buf.AckBatch(ackCount); err == nil {
					log.Printf("[agent] synced %d buffered events (remaining=%d)", ackCount, a.buf.Len())
				}
			}
			if a.buf.Len() > 0 {
				go a.flushOfflineBuffer()
			}

		case "blocked":
			a.mu.Lock()
			a.blocked = true
			a.mu.Unlock()
			return
		}
	}
}

func (a *Agent) sendJSON(msg wsMessage) error {
	a.mu.RLock()
	conn := a.conn
	connected := a.connected
	a.mu.RUnlock()

	if !connected || conn == nil {
		return websocket.ErrCloseSent
	}

	a.writeMu.Lock()
	defer a.writeMu.Unlock()
	_ = conn.SetWriteDeadline(time.Now().Add(4 * time.Second))
	return conn.WriteJSON(msg)
}

func (a *Agent) emitOrBuffer(evType string, data any, ts int64) {
	if ts <= 0 {
		ts = time.Now().UnixMilli()
	}
	err := a.sendJSON(wsMessage{
		Type:      evType,
		Timestamp: ts,
		Data:      data,
	})
	if err != nil {
		_ = a.buf.Append(buffer.BufferedEvent{
			Type:      evType,
			Timestamp: ts,
			Data:      data,
		})
	}
}

func (a *Agent) flushOfflineBuffer() {
	a.mu.Lock()
	if !a.connected || a.syncInFlight {
		a.mu.Unlock()
		return
	}
	events, err := a.buf.PeekBatch(50)
	if err != nil || len(events) == 0 {
		a.mu.Unlock()
		return
	}
	a.syncInFlight = true
	a.pendingSyncSize = len(events)
	a.mu.Unlock()

	err = a.sendJSON(wsMessage{
		Type:      "offline_sync",
		Timestamp: time.Now().UnixMilli(),
		Data: map[string]any{
			"events": events,
		},
	})
	if err != nil {
		a.mu.Lock()
		a.syncInFlight = false
		a.pendingSyncSize = 0
		a.mu.Unlock()
	}
}

func (a *Agent) heartbeatLoop() {
	defer a.wg.Done()
	for {
		interval := time.Duration(a.heartbeatMs.Load()) * time.Millisecond
		if !a.sleepCtx(interval) {
			return
		}
		a.mu.RLock()
		connected := a.connected
		a.mu.RUnlock()
		if !connected {
			continue
		}

		winTitle, winProc := monitor.GetActiveWindow()
		_ = a.sendJSON(wsMessage{
			Type:      "heartbeat",
			Timestamp: time.Now().UnixMilli(),
			Data: map[string]string{
				"ip_address":     a.identity.IPAddress,
				"active_window":  winTitle,
				"active_process": winProc,
			},
		})
	}
}

func (a *Agent) screenshotLoop() {
	defer a.wg.Done()
	if a.cfg.DisableScreenshot {
		<-a.ctx.Done()
		return
	}

	for {
		waitDur := time.Duration(a.screenshotMs.Load()) * time.Millisecond
		quality := a.cfg.JpegQuality
		if a.liveEnabled.Load() {
			fps := int(a.liveFPS.Load())
			if fps < 1 {
				fps = 1
			}
			waitDur = time.Second / time.Duration(fps)
			quality = a.cfg.LiveJpegQuality
		}

		timer := time.NewTimer(waitDur)
		select {
		case <-a.ctx.Done():
			timer.Stop()
			return
		case <-a.liveWakeCh:
			timer.Stop()
		case <-timer.C:
		}

		a.mu.RLock()
		connected := a.connected
		a.mu.RUnlock()
		if !connected {
			continue
		}

		imgB64, w, h, err := monitor.CaptureScreenJPEG(a.cfg.MaxScreenWidth, quality)
		if err != nil {
			continue
		}
		winTitle, _ := monitor.GetActiveWindow()
		_ = a.sendJSON(wsMessage{
			Type:      "screenshot",
			Timestamp: time.Now().UnixMilli(),
			Data: map[string]any{
				"image":         imgB64,
				"width":         w,
				"height":        h,
				"active_window": winTitle,
			},
		})
	}
}

func (a *Agent) networkLoop() {
	defer a.wg.Done()
	for {
		interval := time.Duration(a.netCheckMs.Load()) * time.Millisecond
		if !a.sleepCtx(interval) {
			return
		}

		events := a.netWatch.Check()
		for _, ev := range events {
			ts := time.Now().UnixMilli()
			if ev.EventKind == "NETWORK_ALERT" {
				a.emitOrBuffer("network_alert", map[string]string{
					"reason": ev.Reason,
					"detail": ev.Detail,
				}, ts)
			} else if ev.EventKind == "DISCONNECT_EVENT" {
				a.emitOrBuffer("disconnect_event", map[string]string{
					"reason": ev.Reason,
					"detail": ev.Detail,
				}, ts)
			}
		}
	}
}

func (a *Agent) gitLoop() {
	defer a.wg.Done()
	interval := time.Duration(a.cfg.GitPollIntervalMs) * time.Millisecond
	for {
		if !a.sleepCtx(interval) {
			return
		}

		events := a.gitWatch.Poll()
		if len(events) == 0 {
			continue
		}
		a.emitOrBuffer("git_activity", map[string]any{
			"entries": events,
		}, time.Now().UnixMilli())
	}
}

func (a *Agent) trafficLoop() {
	defer a.wg.Done()
	interval := time.Duration(a.cfg.TrafficPollIntervalMs) * time.Millisecond
	for {
		if !a.sleepCtx(interval) {
			return
		}

		entries := a.traffic.Poll()
		if len(entries) == 0 {
			continue
		}
		a.emitOrBuffer("traffic", map[string]any{
			"entries": entries,
		}, time.Now().UnixMilli())
	}
}

func (a *Agent) sleepCtx(d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-a.ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
