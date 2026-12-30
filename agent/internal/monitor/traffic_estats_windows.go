//go:build windows

package monitor

import (
	"net"
	"syscall"
	"unsafe"
)

var (
	iphlpapi                     = syscall.NewLazyDLL("iphlpapi.dll")
	procSetPerTcpConnectionEStat = iphlpapi.NewProc("SetPerTcpConnectionEStats")
	procGetPerTcpConnectionEStat = iphlpapi.NewProc("GetPerTcpConnectionEStats")
)

const (
	tcpConnectionEstatsData = 1
	mibTCPStateEstab        = 5
	errorAccessDenied       = 5
)

type mibTCPRow struct {
	dwState      uint32
	dwLocalAddr  uint32
	dwLocalPort  uint32
	dwRemoteAddr uint32
	dwRemotePort uint32
}

type tcpEstatsDataRwV0 struct {
	enableCollection uint8
}

// Mirrors Windows TCP_ESTATS_DATA_ROD_v0 (12 * uint64 = 96 bytes).
type tcpEstatsDataRodV0 struct {
	DataBytesOut        uint64
	DataSegsOut         uint64
	DataBytesIn         uint64
	DataSegsIn          uint64
	SegsOut             uint64
	SegsIn              uint64
	SoftErrors          uint32
	SoftErrorReason     uint32
	SndUna              uint32
	SndNxt              uint32
	SndMax              uint32
	ThruBytesAcked      uint64
	RcvNxt              uint32
	ThruBytesReceived   uint64
}

func ipToNetworkUint32(ipStr string) (uint32, bool) {
	ip := net.ParseIP(ipStr).To4()
	if ip == nil {
		return 0, false
	}
	return uint32(ip[0]) | uint32(ip[1])<<8 | uint32(ip[2])<<16 | uint32(ip[3])<<24, true
}

func portToNetworkUint32(port uint32) uint32 {
	p := uint16(port)
	return uint32((p>>8)|(p<<8))
}

func readPerTcpEStats(localIP string, localPort uint32, remoteIP string, remotePort uint32) (bytesIn uint64, bytesOut uint64, ok bool, accessDenied bool) {
	lAddr, lOk := ipToNetworkUint32(localIP)
	rAddr, rOk := ipToNetworkUint32(remoteIP)
	if !lOk || !rOk {
		return 0, 0, false, false
	}

	row := mibTCPRow{
		dwState:      mibTCPStateEstab,
		dwLocalAddr:  lAddr,
		dwLocalPort:  portToNetworkUint32(localPort),
		dwRemoteAddr: rAddr,
		dwRemotePort: portToNetworkUint32(remotePort),
	}

	rw := tcpEstatsDataRwV0{enableCollection: 1}
	ret, _, _ := procSetPerTcpConnectionEStat.Call(
		uintptr(unsafe.Pointer(&row)),
		uintptr(tcpConnectionEstatsData),
		uintptr(unsafe.Pointer(&rw)),
		0,
		uintptr(unsafe.Sizeof(rw)),
		0,
	)
	if ret == errorAccessDenied {
		return 0, 0, false, true
	}
	if ret != 0 {
		return 0, 0, false, false
	}

	var rod tcpEstatsDataRodV0
	ret, _, _ = procGetPerTcpConnectionEStat.Call(
		uintptr(unsafe.Pointer(&row)),
		uintptr(tcpConnectionEstatsData),
		0, 0, 0,
		0, 0, 0,
		uintptr(unsafe.Pointer(&rod)),
		0,
		uintptr(unsafe.Sizeof(rod)),
	)
	if ret == errorAccessDenied {
		return 0, 0, false, true
	}
	if ret != 0 {
		return 0, 0, false, false
	}

	return rod.DataBytesIn, rod.DataBytesOut, true, false
}
