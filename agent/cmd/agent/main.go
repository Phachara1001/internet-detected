package main

import (
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"contest-agent/internal/client"
	"contest-agent/internal/config"
)

func setupLogging(preferredPath string) *os.File {
	candidates := []string{}
	if preferredPath != "" {
		candidates = append(candidates, preferredPath)
	}
	if exe, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), "agent.log"))
	}

	for _, p := range candidates {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			continue
		}
		f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
		if err == nil {
			log.SetOutput(io.MultiWriter(os.Stderr, f))
			return f
		}
	}
	return nil
}

func main() {
	cfg := config.Load()
	logFile := setupLogging(cfg.LogPath)
	if logFile != nil {
		defer logFile.Close()
	}

	agent := client.New(cfg)

	if runAsServiceIfApplicable(agent) {
		return
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	go func() {
		sig := <-sigCh
		log.Printf("[main] received signal %v", sig)
		agent.Stop("AGENT_SHUTDOWN", "Process terminated")
	}()

	agent.Run()
}
