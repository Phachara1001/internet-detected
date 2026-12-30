package identity

import (
	"crypto/sha256"
	"encoding/hex"
	"net"
	"net/url"
	"os"
	"strings"
)

type MachineIdentity struct {
	MACAddress  string `json:"mac_address"`
	MachineUUID string `json:"machine_uuid"`
	Hostname    string `json:"hostname"`
	IPAddress   string `json:"ip_address"`
}

func Collect(masterURL string) MachineIdentity {
	hostname, err := os.Hostname()
	if err != nil || strings.TrimSpace(hostname) == "" {
		hostname = "UNKNOWN-HOST"
	}

	masterIP := extractHostIP(masterURL)
	ip, mac := pickPrimaryInterface(masterIP)

	if mac == "" {
		// Deterministic fallback MAC derived from hostname for loopback/virtual environments
		sum := sha256.Sum256([]byte(hostname))
		mac = strings.ToUpper(strings.Join([]string{
			"02",
			hex.EncodeToString(sum[0:1]),
			hex.EncodeToString(sum[1:2]),
			hex.EncodeToString(sum[2:3]),
			hex.EncodeToString(sum[3:4]),
			hex.EncodeToString(sum[4:5]),
		}, ":"))
	}

	uuid := readMachineUUID()
	if uuid == "" {
		sum := sha256.Sum256([]byte(hostname + "|" + mac))
		uuid = hex.EncodeToString(sum[:16])
	}

	return MachineIdentity{
		MACAddress:  normalizeMAC(mac),
		MachineUUID: uuid,
		Hostname:    hostname,
		IPAddress:   ip,
	}
}

func normalizeMAC(mac string) string {
	return strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(mac), "-", ":"))
}

func extractHostIP(rawURL string) net.IP {
	if rawURL == "" {
		return nil
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil
	}
	host := u.Hostname()
	if host == "" {
		return nil
	}
	return net.ParseIP(host)
}

func isVirtualName(name string) bool {
	n := strings.ToLower(name)
	for _, kw := range []string{"vmware", "virtualbox", "vethernet", "hyper-v", "vbox", "wsl", "docker", "loopback", "tap-", "tun"} {
		if strings.Contains(n, kw) {
			return true
		}
	}
	return false
}

func pickPrimaryInterface(targetIP net.IP) (string, string) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", ""
	}

	type candidate struct {
		ip        string
		mac       string
		inSubnet  bool
		isVirtual bool
	}
	var candidates []candidate

	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		mac := normalizeMAC(iface.HardwareAddr.String())
		virt := isVirtualName(iface.Name)

		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
				continue
			}

			inSub := false
			if targetIP != nil && targetIP.To4() != nil {
				inSub = ipNet.Contains(targetIP.To4())
			}
			candidates = append(candidates, candidate{
				ip:        ip4.String(),
				mac:       mac,
				inSubnet:  inSub,
				isVirtual: virt,
			})
		}
	}

	// Priority: matching subnet > non-virtual > any with MAC > first candidate
	for _, c := range candidates {
		if c.inSubnet && c.mac != "" {
			return c.ip, c.mac
		}
	}
	for _, c := range candidates {
		if !c.isVirtual && c.mac != "" {
			return c.ip, c.mac
		}
	}
	for _, c := range candidates {
		if c.mac != "" {
			return c.ip, c.mac
		}
	}
	if len(candidates) > 0 {
		return candidates[0].ip, candidates[0].mac
	}
	if targetIP != nil && targetIP.IsLoopback() {
		return "127.0.0.1", ""
	}
	return "127.0.0.1", ""
}
