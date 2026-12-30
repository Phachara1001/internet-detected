'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io: ioClient } = require('socket.io-client');
const { createMasterServer } = require('../src/index');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 10000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

async function run() {
  const agentBin = path.resolve(__dirname, '..', '..', 'agent', 'bin', 'contest-agent-test.exe');
  assert.ok(fs.existsSync(agentBin), `Agent test binary not found: ${agentBin}`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contest-e2e-test-'));
  const dbPath = path.join(tempDir, 'e2e.db');
  const bufPath = path.join(tempDir, 'offline_buffer.jsonl');

  const master = createMasterServer({
    port: 0,
    host: '127.0.0.1',
    dbPath,
    dnsPort: 15355,
    discoveryPort: 13003,
    allowLocalhostAgent: true,
    autoStartDns: false,
    enableDiscoveryBeacon: true,
    dropThresholdMs: 5000,
    disconnectThresholdMs: 15000,
    watchdogIntervalMs: 500,
  });

  const info = await master.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  const wsUrl = `ws://127.0.0.1:${info.port}/ws/agent`;

  let agentProc = null;
  let uiSocket = null;
  let agentStderr = '';

  try {
    // Spawn real compiled Go ContestAgent binary
    agentProc = spawn(
      agentBin,
      [
        '-master',
        wsUrl,
        '-buffer',
        bufPath,
        '-discovery-port',
        '13003',
        '-no-screenshot',
      ],
      { windowsHide: true }
    );
    agentProc.stderr.on('data', (chunk) => {
      agentStderr += chunk.toString('utf8');
    });

    // 1. Wait for real Go Agent to register
    const machine = await waitFor(async () => {
      const res = await fetch(`${baseUrl}/api/machines?role=UNREGISTERED`);
      const data = await res.json();
      return data.machines && data.machines.length > 0 ? data.machines[0] : null;
    }, 10000);

    assert.ok(machine.mac_address && machine.mac_address.includes(':'), 'Valid MAC required');
    assert.ok(machine.machine_uuid && machine.machine_uuid.length > 4, 'Valid UUID required');
    assert.ok(machine.hostname && machine.hostname.length > 0, 'Valid hostname required');
    assert.ok(machine.ip_address && machine.ip_address.length > 0, 'Valid IP required');
    console.log(
      `[PASS] 1. Real Go Agent registered: host=${machine.hostname} ip=${machine.ip_address} mac=${machine.mac_address}`
    );

    // 2. Lock roster -> Agent becomes REGISTERED
    const lockRes = await fetch(`${baseUrl}/api/setup/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        machineIds: [machine.id],
        customNames: { [machine.id]: 'E2E Test Machine' },
      }),
    });
    assert.strictEqual(lockRes.status, 200);
    const locked = await lockRes.json();
    assert.strictEqual(locked.registered.length, 1);
    assert.strictEqual(locked.registered[0].custom_name, 'E2E Test Machine');

    // 3. Wait for heartbeat from Go Agent
    const initialLastSeen = machine.last_seen;
    const updated = await waitFor(async () => {
      const res = await fetch(`${baseUrl}/api/machines/${machine.id}`);
      const data = await res.json();
      return data.machine.last_seen > initialLastSeen ? data.machine : null;
    }, 8000);
    assert.strictEqual(updated.status, 'ONLINE');
    console.log('[PASS] 2. Roster locked & live heartbeat received from Go Agent');

    // 4. Socket.io Live View toggle handshake with real Go Agent
    uiSocket = ioClient(baseUrl, { transports: ['websocket'] });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Socket.io connect timeout')), 4000);
      uiSocket.once('state:init', () => {
        clearTimeout(t);
        resolve();
      });
    });

    uiSocket.emit('liveview:start', { machineId: machine.id });
    await waitFor(() => agentStderr.includes('live_view enabled=true'), 5000);
    uiSocket.emit('liveview:stop', { machineId: machine.id });
    await waitFor(() => agentStderr.includes('live_view enabled=false'), 5000);
    console.log('[PASS] 3. Live View toggle confirmed end-to-end with Go Agent');

    // 5. Verify connection logs contain CONNECT
    const connLogs = (
      await (await fetch(`${baseUrl}/api/machines/${machine.id}/connection-logs`)).json()
    ).logs;
    assert.ok(connLogs.some((l) => l.event_type === 'CONNECT'), 'Expected CONNECT log');
    console.log(`[PASS] 4. Connection logs verified (${connLogs.length} entries)`);

    console.log('\nALL PHASE 3 GO AGENT E2E TESTS PASSED!');
  } finally {
    if (uiSocket) uiSocket.disconnect();
    if (agentProc && !agentProc.killed) {
      agentProc.kill();
      await sleep(300);
    }
    await master.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('\n[FAIL] Phase 3 E2E test failed:', err);
  process.exit(1);
});
