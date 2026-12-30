package monitor

import (
	"fmt"
	"net"
	"sync"
	"time"

	psnet "github.com/shirou/gopsutil/v3/net"
	"github.com/shirou/gopsutil/v3/process"
)

type TrafficEntry struct {
	ProcessName   string `json:"process_name"`
	RemoteIP      string `json:"remote_ip"`
	RemotePort    int    `json:"remote_port"`
	BytesDownload uint64 `json:"bytes_download"`
	BytesUpload   uint64 `json:"bytes_upload"`
	Timestamp     int64  `json:"timestamp"`
}

type connCounter struct {
	bytesIn  uint64
	bytesOut uint64
}

type TrafficMonitor struct {
	mu           sync.Mutex
	procNameCache map[int32]string
	lastEStats   map[string]connCounter
	seenConns    map[string]int64
	lastTotalIn  uint64
	lastTotalOut uint64
	hasTotal     bool
	estatsDenied bool
}

func NewTrafficMonitor() *TrafficMonitor {
	return &TrafficMonitor{
		procNameCache: make(map[int32]string),
		lastEStats:    make(map[string]connCounter),
		seenConns:     make(map[string]int64),
	}
}

func isExternalIP(ipStr string) bool {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
		return false
	}
	return true
}

func (m *TrafficMonitor) getProcName(pid int32) string {
	if pid <= 0 {
		return "system"
	}
	if name, ok := m.procNameCache[pid]; ok {
		return name
	}
	if p, err := process.NewProcess(pid); err == nil {
		if name, err := p.Name(); err == nil && name != "" {
			m.procNameCache[pid] = name
			return name
		}
	}
	return fmt.Sprintf("pid:%d", pid)
}

func (m *TrafficMonitor) Poll() []TrafficEntry {
	conns, err := psnet.Connections("tcp4")
	if err != nil {
		return nil
	}

	now := time.Now().UnixMilli()
	m.mu.Lock()
	defer m.mu.Unlock()

	type activeConn struct {
		key        string
		localIP    string
		localPort  uint32
		remoteIP   string
		remotePort uint32
		procName   string
		isNew      bool
		hasEStats  bool
		deltaIn    uint64
		deltaOut   uint64
	}

	var active []activeConn
	currentKeys := make(map[string]bool)
	anyEStatsSuccess := false

	for _, c := range conns {
		if c.Status != "ESTABLISHED" && c.Status != "CLOSE_WAIT" && c.Status != "SYN_SENT" {
			continue
		}
		if !isExternalIP(c.Raddr.IP) || c.Raddr.Port == 0 {
			continue
		}

		key := fmt.Sprintf("%s:%d->%s:%d|%d", c.Laddr.IP, c.Laddr.Port, c.Raddr.IP, c.Raddr.Port, c.Pid)
		currentKeys[key] = true
		_, existed := m.seenConns[key]
		m.seenConns[key] = now

		ac := activeConn{
			key:        key,
			localIP:    c.Laddr.IP,
			localPort:  c.Laddr.Port,
			remoteIP:   c.Raddr.IP,
			remotePort: c.Raddr.Port,
			procName:   m.getProcName(c.Pid),
			isNew:      !existed,
		}

		if !m.estatsDenied {
			inB, outB, ok, denied := readPerTcpEStats(c.Laddr.IP, c.Laddr.Port, c.Raddr.IP, c.Raddr.Port)
			if denied {
				m.estatsDenied = true
			} else if ok {
				anyEStatsSuccess = true
				ac.hasEStats = true
				if prev, had := m.lastEStats[key]; had {
					if inB >= prev.bytesIn {
						ac.deltaIn = inB - prev.bytesIn
					}
					if outB >= prev.bytesOut {
						ac.deltaOut = outB - prev.bytesOut
					}
				} else {
					ac.deltaIn = inB
					ac.deltaOut = outB
				}
				m.lastEStats[key] = connCounter{bytesIn: inB, bytesOut: outB}
			}
		}

		active = append(active, ac)
	}

	// Prune closed connections from tracking maps
	for k := range m.seenConns {
		if !currentKeys[k] {
			delete(m.seenConns, k)
			delete(m.lastEStats, k)
		}
	}
	if len(m.procNameCache) > 1000 {
		m.procNameCache = make(map[int32]string)
	}

	if len(active) == 0 {
		return nil
	}

	// Fallback: interface-level IOCounters delta distributed across active external connections
	var fallbackIn, fallbackOut uint64
	if !anyEStatsSuccess {
		if counters, err := psnet.IOCounters(false); err == nil && len(counters) > 0 {
			curIn := counters[0].BytesRecv
			curOut := counters[0].BytesSent
			if m.hasTotal {
				if curIn >= m.lastTotalIn {
					fallbackIn = curIn - m.lastTotalIn
				}
				if curOut >= m.lastTotalOut {
					fallbackOut = curOut - m.lastTotalOut
				}
			}
			m.lastTotalIn = curIn
			m.lastTotalOut = curOut
			m.hasTotal = true
		}
	}

	var entries []TrafficEntry
	nActive := uint64(len(active))
	for _, ac := range active {
		var dl, ul uint64
		if ac.hasEStats {
			dl = ac.deltaIn
			ul = ac.deltaOut
		} else if nActive > 0 {
			dl = fallbackIn / nActive
			ul = fallbackOut / nActive
		}

		// Emit only new connections or connections with meaningful traffic delta
		if ac.isNew || dl > 0 || ul > 0 {
			entries = append(entries, TrafficEntry{
				ProcessName:   ac.procName,
				RemoteIP:      ac.remoteIP,
				RemotePort:    int(ac.remotePort),
				BytesDownload: dl,
				BytesUpload:   ul,
				Timestamp:     now,
			})
		}
	}

	return entries
}
