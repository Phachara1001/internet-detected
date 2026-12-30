//go:build !windows

package monitor

func readPerTcpEStats(_ string, _ uint32, _ string, _ uint32) (uint64, uint64, bool, bool) {
	return 0, 0, false, true
}
