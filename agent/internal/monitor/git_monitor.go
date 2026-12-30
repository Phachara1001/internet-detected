package monitor

import (
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/shirou/gopsutil/v3/process"
)

type GitEvent struct {
	Command   string `json:"command"`
	FullCLI   string `json:"full_cli"`
	RepoURL   string `json:"repo_url"`
	IsRemote  bool   `json:"is_remote"`
	Timestamp int64  `json:"timestamp"`
}

var (
	targetGitProcs = map[string]bool{
		"git.exe":              true,
		"git":                  true,
		"git-remote-https.exe": true,
		"git-remote-https":     true,
		"git-remote-http.exe":  true,
		"git-remote-http":      true,
		"ssh.exe":              true,
		"ssh":                  true,
		"scp.exe":              true,
		"scp":                  true,
	}

	remoteGitCommands = map[string]bool{
		"clone":     true,
		"push":      true,
		"pull":      true,
		"fetch":     true,
		"ls-remote": true,
		"submodule": true,
		"ssh":       true,
		"scp":       true,
	}

	repoURLRegex = regexp.MustCompile(`(?i)(https?://[^\s"'<>]+|ssh://[^\s"'<>]+|git://[^\s"'<>]+|git@[a-z0-9._-]+:[a-z0-9._/-]+)`)
)

func ParseGitCommand(procName, cmdline string) (GitEvent, bool) {
	cleanProc := strings.ToLower(strings.TrimSpace(procName))
	if !targetGitProcs[cleanProc] {
		return GitEvent{}, false
	}

	cli := strings.TrimSpace(cmdline)
	if cli == "" {
		cli = procName
	}

	tokens := splitArgs(cli)
	repoURL := ""
	if match := repoURLRegex.FindString(cli); match != "" {
		repoURL = strings.TrimRight(match, `"'.,;`)
	}

	command := strings.TrimSuffix(cleanProc, ".exe")
	isRemote := false

	switch command {
	case "git":
		sub := extractGitSubcommand(tokens)
		if sub != "" {
			command = sub
		}
		if remoteGitCommands[command] || repoURL != "" {
			isRemote = true
		}
	case "git-remote-https", "git-remote-http", "ssh", "scp":
		isRemote = true
	}

	return GitEvent{
		Command:   command,
		FullCLI:   cli,
		RepoURL:   repoURL,
		IsRemote:  isRemote,
		Timestamp: time.Now().UnixMilli(),
	}, true
}

func extractGitSubcommand(tokens []string) string {
	if len(tokens) <= 1 {
		return ""
	}
	skipNext := false
	for i := 1; i < len(tokens); i++ {
		tok := tokens[i]
		if skipNext {
			skipNext = false
			continue
		}
		if tok == "-C" || tok == "-c" || tok == "--git-dir" || tok == "--work-tree" || tok == "--namespace" || tok == "--exec-path" {
			skipNext = true
			continue
		}
		if strings.HasPrefix(tok, "-") {
			continue
		}
		return strings.ToLower(tok)
	}
	return ""
}

func splitArgs(s string) []string {
	var args []string
	var cur strings.Builder
	var quote rune
	for _, r := range s {
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				cur.WriteRune(r)
			}
			continue
		}
		if r == '"' || r == '\'' {
			quote = r
			continue
		}
		if r == ' ' || r == '\t' {
			if cur.Len() > 0 {
				args = append(args, cur.String())
				cur.Reset()
			}
			continue
		}
		cur.WriteRune(r)
	}
	if cur.Len() > 0 {
		args = append(args, cur.String())
	}
	return args
}

type GitWatcher struct {
	mu      sync.Mutex
	seen    map[string]int64 // "pid:createTime" -> lastSeenMs
}

func NewGitWatcher() *GitWatcher {
	return &GitWatcher{
		seen: make(map[string]int64),
	}
}

func (w *GitWatcher) Poll() []GitEvent {
	procs, err := process.Processes()
	if err != nil {
		return nil
	}

	now := time.Now().UnixMilli()
	var events []GitEvent

	w.mu.Lock()
	defer w.mu.Unlock()

	for _, p := range procs {
		name, err := p.Name()
		if err != nil {
			continue
		}
		if !targetGitProcs[strings.ToLower(strings.TrimSpace(name))] {
			continue
		}
		createTime, _ := p.CreateTime()
		key := fmt.Sprintf("%d:%d", p.Pid, createTime)
		if _, already := w.seen[key]; already {
			w.seen[key] = now
			continue
		}
		w.seen[key] = now

		cmdline, err := p.Cmdline()
		if err != nil {
			cmdline = name
		}
		if ev, ok := ParseGitCommand(name, cmdline); ok {
			events = append(events, ev)
		}
	}

	// Prune stale PID entries older than 2 minutes
	if len(w.seen) > 200 {
		for k, ts := range w.seen {
			if now-ts > 120_000 {
				delete(w.seen, k)
			}
		}
	}

	return events
}
