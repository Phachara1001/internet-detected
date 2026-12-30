package monitor

import "testing"

func TestDiffSnapshots_NewAdapterAndGatewayAndUnplug(t *testing.T) {
	base := NetworkSnapshot{
		Adapters: []AdapterInfo{
			{Name: "Ethernet", IP: "192.168.10.21", MAC: "AA:BB:CC:DD:EE:01", IsUp: true, IsWireless: false},
		},
		Gateways: map[string]string{
			"192.168.10.21": "192.168.10.1",
		},
	}

	// Same snapshot -> no events
	if evs := DiffSnapshots(base, base, "192.168.10.21"); len(evs) != 0 {
		t.Fatalf("expected no events for identical snapshots, got %+v", evs)
	}

	// New USB tethering adapter added
	withTether := NetworkSnapshot{
		Adapters: []AdapterInfo{
			{Name: "Ethernet", IP: "192.168.10.21", MAC: "AA:BB:CC:DD:EE:01", IsUp: true, IsWireless: false},
			{Name: "Remote NDIS", IP: "192.168.42.99", MAC: "11:22:33:44:55:66", IsUp: true, IsWireless: false},
		},
		Gateways: map[string]string{
			"192.168.10.21": "192.168.10.1",
			"192.168.42.99": "192.168.42.1",
		},
	}
	evs := DiffSnapshots(base, withTether, "192.168.10.21")
	if len(evs) < 2 {
		t.Fatalf("expected NEW_NETWORK_ADAPTER and NEW_DEFAULT_GATEWAY events, got %+v", evs)
	}
	if evs[0].EventKind != "NETWORK_ALERT" {
		t.Fatalf("expected NETWORK_ALERT, got %s", evs[0].EventKind)
	}

	// Primary LAN unplugged
	unplugged := NetworkSnapshot{
		Adapters: []AdapterInfo{},
		Gateways: map[string]string{},
	}
	evs2 := DiffSnapshots(base, unplugged, "192.168.10.21")
	if len(evs2) != 1 || evs2[0].EventKind != "DISCONNECT_EVENT" || evs2[0].Reason != "LAN_UNPLUGGED" {
		t.Fatalf("expected DISCONNECT_EVENT LAN_UNPLUGGED, got %+v", evs2)
	}

	// Primary Wi-Fi disabled
	wifiBase := NetworkSnapshot{
		Adapters: []AdapterInfo{
			{Name: "Wi-Fi", IP: "192.168.10.22", MAC: "AA:BB:CC:DD:EE:02", IsUp: true, IsWireless: true},
		},
		Gateways: map[string]string{"192.168.10.22": "192.168.10.1"},
	}
	evs3 := DiffSnapshots(wifiBase, unplugged, "192.168.10.22")
	if len(evs3) != 1 || evs3[0].Reason != "WIFI_DISABLED" {
		t.Fatalf("expected WIFI_DISABLED, got %+v", evs3)
	}
}
