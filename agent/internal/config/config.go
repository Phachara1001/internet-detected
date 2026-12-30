package config

import (
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strconv"
)

type Config struct {
	MasterURL              string `json:"master_url"`
	DiscoveryPort          int    `json:"discovery_port"`
	BufferPath             string `json:"buffer_path"`
	LogPath                string `json:"log_path"`
	HeartbeatIntervalMs    int    `json:"heartbeat_interval_ms"`
	ScreenshotIntervalMs   int    `json:"screenshot_interval_ms"`
	NetworkCheckIntervalMs int    `json:"network_check_interval_ms"`
	GitPollIntervalMs      int    `json:"git_poll_interval_ms"`
	TrafficPollIntervalMs  int    `json:"traffic_poll_interval_ms"`
	MaxScreenWidth         int    `json:"max_screen_width"`
	JpegQuality            int    `json:"jpeg_quality"`
	LiveJpegQuality        int    `json:"live_jpeg_quality"`
	DisableScreenshot      bool   `json:"disable_screenshot"`
}

func Default() Config {
	exeDir := getExeDir()
	bufferPath := filepath.Join(exeDir, "offline_buffer.jsonl")
	logPath := filepath.Join(exeDir, "agent.log")
	if progData := os.Getenv("ProgramData"); progData != "" {
		bufferPath = filepath.Join(progData, "ContestAgent", "offline_buffer.jsonl")
		logPath = filepath.Join(progData, "ContestAgent", "agent.log")
	}

	return Config{
		MasterURL:              "",
		DiscoveryPort:          3001,
		BufferPath:             bufferPath,
		LogPath:                logPath,
		HeartbeatIntervalMs:    2000,
		ScreenshotIntervalMs:   6000,
		NetworkCheckIntervalMs: 5000,
		GitPollIntervalMs:      1000,
		TrafficPollIntervalMs:  4000,
		MaxScreenWidth:         1280,
		JpegQuality:            55,
		LiveJpegQuality:        45,
		DisableScreenshot:      false,
	}
}

func getExeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

func Load() Config {
	cfg := Default()

	fs := flag.NewFlagSet("contest-agent", flag.ContinueOnError)
	defaultConfigPath := filepath.Join(getExeDir(), "agent-config.json")
	configPath := fs.String("config", defaultConfigPath, "Path to JSON config file")
	masterFlag := fs.String("master", "", "Master WebSocket URL (e.g. ws://192.168.1.10:3000/ws/agent)")
	bufferFlag := fs.String("buffer", "", "Path to offline buffer JSONL file")
	logFlag := fs.String("log", "", "Path to agent log file")
	discoveryPortFlag := fs.Int("discovery-port", 0, "UDP discovery port")
	noScreenFlag := fs.Bool("no-screenshot", false, "Disable screenshot capture")
	_ = fs.Parse(os.Args[1:])

	// 1. Optional JSON config file
	if *configPath != "" {
		if raw, err := os.ReadFile(*configPath); err == nil {
			_ = json.Unmarshal(raw, &cfg)
		}
	}

	// 2. Environment variables override
	if v := os.Getenv("CONTEST_MASTER_URL"); v != "" {
		cfg.MasterURL = v
	}
	if v := os.Getenv("CONTEST_DISCOVERY_PORT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			cfg.DiscoveryPort = n
		}
	}
	if v := os.Getenv("CONTEST_BUFFER_PATH"); v != "" {
		cfg.BufferPath = v
	}
	if v := os.Getenv("CONTEST_LOG_PATH"); v != "" {
		cfg.LogPath = v
	}
	if v := os.Getenv("CONTEST_NO_SCREENSHOT"); v == "1" || v == "true" {
		cfg.DisableScreenshot = true
	}

	// 3. CLI flags override
	if *masterFlag != "" {
		cfg.MasterURL = *masterFlag
	}
	if *bufferFlag != "" {
		cfg.BufferPath = *bufferFlag
	}
	if *logFlag != "" {
		cfg.LogPath = *logFlag
	}
	if *discoveryPortFlag > 0 {
		cfg.DiscoveryPort = *discoveryPortFlag
	}
	if *noScreenFlag {
		cfg.DisableScreenshot = true
	}

	// Guardrails
	if cfg.DiscoveryPort <= 0 {
		cfg.DiscoveryPort = 3001
	}
	if cfg.HeartbeatIntervalMs < 500 {
		cfg.HeartbeatIntervalMs = 2000
	}
	if cfg.ScreenshotIntervalMs < 1000 {
		cfg.ScreenshotIntervalMs = 6000
	}
	if cfg.NetworkCheckIntervalMs < 1000 {
		cfg.NetworkCheckIntervalMs = 5000
	}
	if cfg.GitPollIntervalMs < 250 {
		cfg.GitPollIntervalMs = 1000
	}
	if cfg.TrafficPollIntervalMs < 1000 {
		cfg.TrafficPollIntervalMs = 4000
	}
	if cfg.MaxScreenWidth < 320 {
		cfg.MaxScreenWidth = 1280
	}
	if cfg.JpegQuality < 10 || cfg.JpegQuality > 95 {
		cfg.JpegQuality = 55
	}
	if cfg.LiveJpegQuality < 10 || cfg.LiveJpegQuality > 95 {
		cfg.LiveJpegQuality = 45
	}

	return cfg
}
