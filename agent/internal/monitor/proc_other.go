//go:build !windows

package monitor

import "os/exec"

func hideConsoleWindow(_ *exec.Cmd) {}
