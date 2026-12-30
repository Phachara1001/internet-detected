//go:build !windows

package main

import "contest-agent/internal/client"

func runAsServiceIfApplicable(_ *client.Agent) bool {
	return false
}
