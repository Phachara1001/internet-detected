'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 15000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch {
      // ignore while starting up
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms`);
}

async function run() {
  const rootDir = path.resolve(__dirname, '..', '..');
  const masterExe = path.join(rootDir, 'dist', 'ContestMaster.exe');
  const agentExe = path.join(rootDir, 'dist', 'ContestAgent.exe');

  assert.ok(fs.existsSync(masterExe), `Missing ${masterExe}`);
  assert.ok(fs.existsSync(agentExe), `Missing ${agentExe}`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contest-exe-e2e-'));
  const dbPath = path.join(tempDir, 'exe-contest.db');
  const bufPath = path.join(tempDir, 'offline_buffer.jsonl');
  const port = 13456;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/agent`;

  let masterProc = null;
  let agentProc = null;
  let masterOut = '';

  try {
    // 1. Launch REAL ContestMaster.exe
    masterProc = spawn(
      masterExe,
      ['--no-browser', '--host', '127.0.0.1', '--port', String(port), '--db-path', dbPath],
      {
        cwd: tempDir,
        env: {
          ...process.env,
          LOCALAPPDATA: tempDir,
          DISCOVERY_PORT: '13457',
          AUTO_START_DNS: 'false',
        },
        windowsHide: true,
      }
    );
    masterProc.stdout.on('data', (d) => (masterOut += d.toString('utf8')));
    masterProc.stderr.on('data', (d) => (masterOut += d.toString('utf8')));

    const health = await waitFor(async () => {
      const r = await fetch(`${baseUrl}/api/health`);
      if (!r.ok) return null;
      return r.json();
    }, 15000);
    assert.strictEqual(health.ok, true);
    console.log(`[PASS] 1. ContestMaster.exe started & /api/health OK (port=${port})`);

    // 2. Verify embedded Vue 3 UI assets served by ContestMaster.exe
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('<div id="app">'), 'Expected embedded Vue #app mount');
    const jsMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    const cssMatch = html.match(/href="(\/assets\/[^"]+\.css)"/);
    assert.ok(jsMatch && cssMatch, 'Expected JS & CSS asset links in embedded HTML');
    const jsRes = await fetch(`${baseUrl}${jsMatch[1]}`);
    const cssRes = await fetch(`${baseUrl}${cssMatch[1]}`);
    assert.strictEqual(jsRes.status, 200);
    assert.strictEqual(cssRes.status, 200);
    console.log('[PASS] 2. Embedded Vue 3 Dashboard & assets served cleanly from ContestMaster.exe');

    // 3. Launch REAL ContestAgent.exe against ContestMaster.exe
    agentProc = spawn(
      agentExe,
      ['-master', wsUrl, '-buffer', bufPath, '-discovery-port', '13457', '-no-screenshot'],
      { windowsHide: true }
    );

    const machine = await waitFor(async () => {
      const r = await fetch(`${baseUrl}/api/machines?role=UNREGISTERED`);
      const data = await r.json();
      return data.machines && data.machines.length > 0 ? data.machines[0] : null;
    }, 12000);
    assert.ok(machine.mac_address && machine.machine_uuid && machine.hostname);
    console.log(
      `[PASS] 3. ContestAgent.exe registered into ContestMaster.exe SQLite (${machine.hostname} / ${machine.ip_address} / ${machine.mac_address})`
    );

    // 4. Roster lock + live heartbeat verification
    const lockRes = await fetch(`${baseUrl}/api/setup/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        machineIds: [machine.id],
        customNames: { [machine.id]: 'EXE Test Machine' },
      }),
    });
    assert.strictEqual(lockRes.status, 200);
    const prevSeen = machine.last_seen;

    const updated = await waitFor(async () => {
      const r = await fetch(`${baseUrl}/api/machines/${machine.id}`);
      const d = await r.json();
      return d.machine.last_seen > prevSeen ? d.machine : null;
    }, 8000);
    assert.strictEqual(updated.status, 'ONLINE');
    assert.strictEqual(updated.role, 'REGISTERED');
    assert.strictEqual(updated.custom_name, 'EXE Test Machine');
    console.log('[PASS] 4. Roster Lock & live heartbeat verified between both real .exe binaries');

    console.log('\nALL PHASE 4 STANDALONE EXE E2E TESTS PASSED!');
  } catch (err) {
    console.error('\n[DEBUG] ContestMaster.exe output:\n', masterOut);
    throw err;
  } finally {
    if (agentProc && !agentProc.killed) {
      agentProc.kill();
      await sleep(250);
    }
    if (masterProc && !masterProc.killed) {
      masterProc.kill();
      await sleep(350);
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('\n[FAIL] Phase 4 EXE E2E test failed:', err);
  process.exit(1);
});
