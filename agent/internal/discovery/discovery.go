package discovery

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"
)

type masterInfo struct {
	Type        string `json:"type"`
	IP          string `json:"ip"`
	HTTPPort    int    `json:"httpPort"`
	WSPath      string `json:"wsPath"`
	DNSPort     int    `json:"dnsPort"`
	ContestName string `json:"contestName"`
}

const discoverPayload = "CONTEST_MASTER_DISCOVER"

func DiscoverMaster(port int, timeout time.Duration) (string, error) {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
	if err != nil {
		return "", err
	}
	defer conn.Close()

	_ = conn.SetReadDeadline(time.Now().Add(timeout))

	targets := []*net.UDPAddr{
		{IP: net.IPv4bcast, Port: port},
		{IP: net.IPv4(127, 0, 0, 1), Port: port},
	}

	payload := []byte(discoverPayload)
	for _, t := range targets {
		_, _ = conn.WriteToUDP(payload, t)
	}

	buf := make([]byte, 2048)
	n, raddr, err := conn.ReadFromUDP(buf)
	if err != nil {
		return "", err
	}

	var info masterInfo
	if err := json.Unmarshal(buf[:n], &info); err != nil {
		return "", err
	}
	if info.Type != "CONTEST_MASTER_INFO" || info.HTTPPort <= 0 {
		return "", errors.New("invalid discovery response")
	}

	ip := strings.TrimSpace(info.IP)
	if ip == "" && raddr != nil {
		ip = raddr.IP.String()
	}
	if ip == "" {
		return "", errors.New("discovery response missing master IP")
	}

	wsPath := strings.TrimSpace(info.WSPath)
	if wsPath == "" {
		wsPath = "/ws/agent"
	}
	if !strings.HasPrefix(wsPath, "/") {
		wsPath = "/" + wsPath
	}

	return fmt.Sprintf("ws://%s:%d%s", ip, info.HTTPPort, wsPath), nil
}
