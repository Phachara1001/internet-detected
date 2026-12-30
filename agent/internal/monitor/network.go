package monitor

import (
	"context"
	"fmt"
	"net"
	"os/exec"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type AdapterInfo struct {
	Name       string `json:"name"`
	IP         string `json:"ip"`
	MAC        string `json:"mac"`
	IsUp       bool   `json:"is_up"`
	IsWireless bool   `json:"is_wireless"`
}

type NetworkSnapshot struct {
	Adapters []AdapterInfo     `json:"adapters"`
	Gateways map[string]string `json:"gateways"` // ifaceIP -> gateway
}

type NetworkChangeEvent struct {
	EventKind string `json:"event_kind"` // "NETWORK_ALERT" | "DISCONNECT_EVENT"
	Reason    string `json:"reason"`
	Detail    string `json:"detail"`
}

type NetworkWatcher struct {
	mu          sync.Mutex
	baseline    NetworkSnapshot
	expectedIP  string
	initialized bool
	lastAlerted map[string]time.Time
}

func NewNetworkWatcher() *NetworkWatcher {
	return &NetworkWatcher{
		lastAlerted: make(map[string]time.Time),
	}
}

func isWirelessName(name string) bool {
	n := strings.ToLower(name)
	return strings.Contains(n, "wi-fi") ||
		strings.Contains(n, "wifi") ||
		strings.Contains(n, "wlan") ||
		strings.Contains(n, "wireless")
}

func CollectNetworkSnapshot() NetworkSnapshot {
	snap := NetworkSnapshot{
		Gateways: readDefaultGateways(),
	}

	ifaces, err := net.Interfaces()
	if err != nil {
		return snap
	}

	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		isUp := iface.Flags&net.FlagUp != 0
		mac := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(iface.HardwareAddr.String()), "-", ":"))
		wireless := isWirelessName(iface.Name)

		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
				continue
			}
			snap.Adapters = append(snap.Adapters, AdapterInfo{
				Name:       iface.Name,
				IP:         ip4.String(),
				MAC:        mac,
				IsUp:       isUp,
				IsWireless: wireless,
			})
		}
	}

	sort.Slice(snap.Adapters, func(i, j int) bool {
		if snap.Adapters[i].Name != snap.Adapters[j].Name {
			return snap.Adapters[i].Name < snap.Adapters[j].Name
		}
		return snap.Adapters[i].IP < snap.Adapters[j].IP
	})
	return snap
}

func readDefaultGateways() map[string]string {
	result := make(map[string]string)
	if runtime.GOOS != "windows" {
		return result
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, "route", "print", "-4")
	hideConsoleWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return result
	}

	type gwCandidate struct {
		gw     string
		metric int
	}
	best := make(map[string]gwCandidate)

	for _, line := range strings.Split(string(out), "\n") {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "0.0.0.0") {
			continue
		}
		parts := strings.Fields(trimmed)
		if len(parts) < 5 || parts[0] != "0.0.0.0" || parts[1] != "0.0.0.0" {
			continue
		}
		gw := parts[2]
		ifaceIP := parts[3]
		metric, err := strconv.Atoi(parts[4])
		if err != nil {
			metric = 9999
		}
		if prev, ok := best[ifaceIP]; !ok || metric < prev.metric {
			best[ifaceIP] = gwCandidate{gw: gw, metric: metric}
		}
	}

	for ifaceIP, c := range best {
		result[ifaceIP] = c.gw
	}
	return result
}

func (w *NetworkWatcher) SetBaseline(expectedIP string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.baseline = CollectNetworkSnapshot()
	if expectedIP != "" {
		w.expectedIP = expectedIP
	}
	w.initialized = true
}

func (w *NetworkWatcher) Check() []NetworkChangeEvent {
	current := CollectNetworkSnapshot()

	w.mu.Lock()
	defer w.mu.Unlock()

	if !w.initialized {
		w.baseline = current
		w.initialized = true
		return nil
	}

	events := DiffSnapshots(w.baseline, current, w.expectedIP)
	if len(events) == 0 {
		return nil
	}

	// Suppress identical repeated alerts for 30s so Master isn't spammed every 5s
	now := time.Now()
	var filtered []NetworkChangeEvent
	for _, ev := range events {
		key := ev.EventKind + "|" + ev.Reason + "|" + ev.Detail
		if prev, ok := w.lastAlerted[key]; ok && now.Sub(prev) < 30*time.Second {
			continue
		}
		w.lastAlerted[key] = now
		filtered = append(filtered, ev)
	}
	return filtered
}

func DiffSnapshots(baseline, current NetworkSnapshot, expectedIP string) []NetworkChangeEvent {
	var events []NetworkChangeEvent

	baseByIP := make(map[string]AdapterInfo)
	baseByName := make(map[string]AdapterInfo)
	for _, a := range baseline.Adapters {
		baseByIP[a.IP] = a
		if _, ok := baseByName[a.Name]; !ok {
			baseByName[a.Name] = a
		}
	}

	curByIP := make(map[string]AdapterInfo)
	for _, a := range current.Adapters {
		curByIP[a.IP] = a
	}

	// 1. Detect new active IPv4 adapter (e.g., USB Tethering, Mobile Hotspot, new Wi-Fi)
	for _, a := range current.Adapters {
		if !a.IsUp {
			continue
		}
		if prev, ok := baseByIP[a.IP]; ok && prev.IsUp {
			continue
		}
		events = append(events, NetworkChangeEvent{
			EventKind: "NETWORK_ALERT",
			Reason:    "NEW_NETWORK_ADAPTER",
			Detail:    fmt.Sprintf("New active network adapter detected: %s (%s, MAC %s)", a.Name, a.IP, a.MAC),
		})
	}

	// 2. Detect default gateway changes or newly added default gateways
	for ifaceIP, curGW := range current.Gateways {
		if baseGW, existed := baseline.Gateways[ifaceIP]; !existed {
			events = append(events, NetworkChangeEvent{
				EventKind: "NETWORK_ALERT",
				Reason:    "NEW_DEFAULT_GATEWAY",
				Detail:    fmt.Sprintf("New default gateway added on %s: %s", ifaceIP, curGW),
			})
		} else if baseGW != curGW {
			events = append(events, NetworkChangeEvent{
				EventKind: "NETWORK_ALERT",
				Reason:    "GATEWAY_CHANGED",
				Detail:    fmt.Sprintf("Default gateway changed on %s: %s -> %s", ifaceIP, baseGW, curGW),
			})
		}
	}

	// 3. Detect primary competition adapter going DOWN or disappearing
	if expectedIP != "" && expectedIP != "127.0.0.1" {
		baseAdapter, hadBase := baseByIP[expectedIP]
		curAdapter, hasCur := curByIP[expectedIP]
		if hadBase && baseAdapter.IsUp && (!hasCur || !curAdapter.IsUp) {
			reason := "LAN_UNPLUGGED"
			detail := fmt.Sprintf("Competition adapter %s (%s) went down or disconnected", baseAdapter.Name, expectedIP)
			if baseAdapter.IsWireless {
				reason = "WIFI_DISABLED"
				detail = fmt.Sprintf("Wireless adapter %s (%s) was disabled or disconnected", baseAdapter.Name, expectedIP)
			}
			events = append(events, NetworkChangeEvent{
				EventKind: "DISCONNECT_EVENT",
				Reason:    reason,
				Detail:    detail,
			})
		}
	}

	return events
}
