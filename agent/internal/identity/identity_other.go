//go:build !windows

package identity

func readMachineUUID() string {
	return ""
}
