package monitor

import "testing"

func TestParseGitCommand(t *testing.T) {
	// Local commit
	ev, ok := ParseGitCommand("git.exe", `"C:\Program Files\Git\cmd\git.exe" -C "D:\repo" commit -m "fix bug"`)
	if !ok {
		t.Fatal("expected git commit to match")
	}
	if ev.Command != "commit" || ev.IsRemote || ev.RepoURL != "" {
		t.Fatalf("unexpected local git event: %+v", ev)
	}

	// Remote clone
	ev2, ok := ParseGitCommand("git.exe", `git clone https://github.com/openai/example.git`)
	if !ok {
		t.Fatal("expected git clone to match")
	}
	if ev2.Command != "clone" || !ev2.IsRemote || ev2.RepoURL != "https://github.com/openai/example.git" {
		t.Fatalf("unexpected clone event: %+v", ev2)
	}

	// SSH git remote
	ev3, ok := ParseGitCommand("ssh.exe", `ssh.exe git@github.com:team/secret.git`)
	if !ok {
		t.Fatal("expected ssh to match")
	}
	if !ev3.IsRemote || ev3.RepoURL != "git@github.com:team/secret.git" {
		t.Fatalf("unexpected ssh event: %+v", ev3)
	}

	// git-remote-https helper
	ev4, ok := ParseGitCommand("git-remote-https.exe", `git-remote-https origin https://gitlab.com/user/repo.git`)
	if !ok || !ev4.IsRemote || ev4.RepoURL != "https://gitlab.com/user/repo.git" {
		t.Fatalf("unexpected git-remote-https event: %+v (ok=%v)", ev4, ok)
	}

	// Non-git process
	if _, ok := ParseGitCommand("notepad.exe", "notepad.exe notes.txt"); ok {
		t.Fatal("notepad.exe should not match git monitor")
	}
}
