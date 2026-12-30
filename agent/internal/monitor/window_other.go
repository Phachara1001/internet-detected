//go:build !windows

package monitor

func GetActiveWindow() (string, string) {
	return "", ""
}
