'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');
const WebSocket = require('ws');
const { io: ioClient } = require('socket.io-client');
const { createMasterServer } = require('../src/index');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createJsonAgent(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];
    let closedInfo = null;

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      const waiterIdx = waiters.findIndex((w) => w.predicate(msg));
      if (waiterIdx >= 0) {
        const [waiter] = waiters.splice(waiterIdx, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      } else {
        messages.push(msg);
      }
    });

    ws.on('close', (code, reason) => {
      closedInfo = { code, reason: reason ? reason.toString('utf8') : '' };
    });

    ws.once('open', () => {
      resolve({
        ws,
        send(payload) {
          ws.send(JSON.stringify(payload));
        },
        waitForMessage(predicate, timeoutMs = 3000) {
          const existingIdx = messages.findIndex(predicate);
          if (existingIdx >= 0) {
            const [found] = messages.splice(existingIdx, 1);
            return Promise.resolve(found);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const i = waiters.findIndex((w) => w.resolve === res);
              if (i >= 0) waiters.splice(i, 1);
              rej(new Error('Timed out waiting for agent WS message'));
            }, timeoutMs);
            waiters.push({ predicate, resolve: res, timer });
          });
        },
        waitForClose(timeoutMs = 3000) {
          if (closedInfo) return Promise.resolve(closedInfo);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('Timed out waiting for WS close')), timeoutMs);
            ws.once('close', (code, reason) => {
              clearTimeout(timer);
              res({ code, reason: reason ? reason.toString('utf8') : '' });
            });
          });
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', () => res());
            ws.close();
          });
        },
      });
    });

    ws.once('error', reject);
  });
}

function sendUdpDiscovery(port) {
  return new Promise((resolve, reject) => {
    const client = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      client.close();
      reject(new Error('Discovery beacon timeout'));
    }, 2000);

    client.once('message', (msg) => {
      clearTimeout(timer);
      client.close();
      resolve(JSON.parse(msg.toString('utf8')));
    });

    client.once('error', (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });

    const buf = Buffer.from('CONTEST_MASTER_DISCOVER');
    client.send(buf, 0, buf.length, port, '127.0.0.1');
  });
}

// Minimal valid 1x1 JPEG bytes
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

async function runTests() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contest-master-test-'));
  const dbPath = path.join(tempDir, 'test.db');

  const master = createMasterServer({
    port: 0,
    host: '127.0.0.1',
    dbPath,
    dnsPort: 15353,
    discoveryPort: 13001,
    dropThresholdMs: 300,
    disconnectThresholdMs: 700,
    watchdogIntervalMs: 100,
    allowLocalhostAgent: true,
    autoStartDns: false,
  });

  const info = await master.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  const wsUrl = `ws://127.0.0.1:${info.port}/ws/agent`;

  let agent1 = null;
  let agent2 = null;
  let agent3 = null;
  let uiSocket = null;

  try {
    // 1. Health & Network Interface Scanner
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.port, info.port);

    const ifaceRes = await fetch(`${baseUrl}/api/setup/interfaces`);
    assert.strictEqual(ifaceRes.status, 200);
    const { interfaces } = await ifaceRes.json();
    assert.ok(Array.isArray(interfaces), 'interfaces must be an array');
    console.log(`[PASS] 1. Health & Interfaces (${interfaces.length} adapters detected)`);

    // 2. Configure Competition Network & bind Local DNS on 127.0.0.1:15353
    const netRes = await fetch(`${baseUrl}/api/setup/network`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Loopback Test',
        ip: '127.0.0.1',
        netmask: '255.0.0.0',
        subnet: '127.0.0.0/8',
        gateway: '127.0.0.1',
        dnsPort: 15353,
        contestName: 'Test Contest 2026',
      }),
    });
    assert.strictEqual(netRes.status, 200);
    const netData = await netRes.json();
    assert.strictEqual(netData.ok, true);
    assert.strictEqual(netData.dnsStatus.running, true);
    assert.strictEqual(netData.dnsStatus.bindIp, '127.0.0.1');
    assert.strictEqual(netData.dnsStatus.port, 15353);

    const beaconInfo = await sendUdpDiscovery(13001);
    assert.strictEqual(beaconInfo.type, 'CONTEST_MASTER_INFO');
    assert.strictEqual(beaconInfo.httpPort, info.port);
    console.log('[PASS] 2. Competition Network, Local DNS (:15353) & Discovery Beacon');

    // 3. Agent 1 connects to staging, gets renamed
    agent1 = await createJsonAgent(wsUrl);
    agent1.send({
      type: 'register',
      data: {
        mac_address: 'aa-bb-cc-dd-ee-01',
        machine_uuid: 'uuid-machine-01',
        hostname: 'PC-TEAM-A',
        ip_address: '127.0.0.1',
      },
    });
    const reg1 = await agent1.waitForMessage((m) => m.type === 'registered');
    assert.strictEqual(reg1.data.role, 'UNREGISTERED');
    const id1 = reg1.data.machine_id;

    const renameRes = await fetch(`${baseUrl}/api/machines/${id1}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ custom_name: 'เครื่อง 01 - ทีม A' }),
    });
    assert.strictEqual(renameRes.status, 200);
    const renamed = await renameRes.json();
    assert.strictEqual(renamed.machine.custom_name, 'เครื่อง 01 - ทีม A');
    console.log('[PASS] 3. Agent 1 staging register & rename');

    // 4. Lock Roster -> Agent 1 becomes REGISTERED
    const lockRes = await fetch(`${baseUrl}/api/setup/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(lockRes.status, 200);
    const locked = await lockRes.json();
    assert.strictEqual(locked.setup.rosterLocked, true);
    assert.strictEqual(locked.registered.length, 1);
    assert.strictEqual(locked.registered[0].id, id1);
    assert.strictEqual(locked.registered[0].role, 'REGISTERED');
    console.log('[PASS] 4. Roster lock promoted Agent 1 to REGISTERED');

    // 5. Agent 2 connects after lock -> UNREGISTERED -> Block closes with 4003
    agent2 = await createJsonAgent(wsUrl);
    agent2.send({
      type: 'register',
      data: {
        mac_address: 'AA:BB:CC:DD:EE:02',
        machine_uuid: 'uuid-machine-02',
        hostname: 'INTRUDER-PC',
        ip_address: '127.0.0.1',
      },
    });
    const reg2 = await agent2.waitForMessage((m) => m.type === 'registered');
    assert.strictEqual(reg2.data.role, 'UNREGISTERED');
    const id2 = reg2.data.machine_id;

    const regListRes = await fetch(`${baseUrl}/api/machines?role=REGISTERED`);
    const regList = await regListRes.json();
    assert.strictEqual(regList.machines.length, 1, 'Intruder must NOT be in REGISTERED list');

    const blockClosePromise = agent2.waitForClose();
    const blockRes = await fetch(`${baseUrl}/api/machines/${id2}/block`, { method: 'POST' });
    assert.strictEqual(blockRes.status, 200);
    const closeInfo = await blockClosePromise;
    assert.strictEqual(closeInfo.code, 4003, 'Blocked agent must be closed with code 4003');

    // Agent 3 connects after lock -> Approve -> REGISTERED
    agent3 = await createJsonAgent(wsUrl);
    agent3.send({
      type: 'register',
      data: {
        mac_address: 'AA:BB:CC:DD:EE:03',
        machine_uuid: 'uuid-machine-03',
        hostname: 'LATE-PC',
        ip_address: '127.0.0.1',
      },
    });
    const reg3 = await agent3.waitForMessage((m) => m.type === 'registered');
    const id3 = reg3.data.machine_id;

    const approveRes = await fetch(`${baseUrl}/api/machines/${id3}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ custom_name: 'เครื่อง 02 - ทีม B' }),
    });
    assert.strictEqual(approveRes.status, 200);
    const approved = await approveRes.json();
    assert.strictEqual(approved.machine.role, 'REGISTERED');
    console.log('[PASS] 5. Post-lock Unregistered isolation, Block (4003), and Approve');

    // 6. DNS enrichment, Traffic filter, Git filter, Screenshot, Network Alert, Offline Sync
    master.dnsServer.seedCacheEntry('140.82.121.4', 'github.com', '127.0.0.1');
    master.dnsServer.seedCacheEntry('104.18.32.7', 'chatgpt.com', '127.0.0.1');

    agent1.send({
      type: 'traffic',
      data: {
        entries: [
          {
            process_name: 'chrome.exe',
            remote_ip: '140.82.121.4',
            remote_port: 443,
            bytes_download: 12000,
            bytes_upload: 2000,
          },
          {
            process_name: 'curl.exe',
            remote_ip: '104.18.32.7',
            remote_port: 443,
            bytes_download: 600000,
            bytes_upload: 10000,
          },
        ],
      },
    });

    agent1.send({
      type: 'git_activity',
      data: {
        entries: [
          { command: 'commit', full_cli: 'git commit -m "init"', repo_url: '' },
          {
            command: 'clone',
            full_cli: 'git clone https://github.com/example/secret.git',
            repo_url: 'https://github.com/example/secret.git',
          },
        ],
      },
    });

    agent1.send({
      type: 'screenshot',
      data: {
        image: TINY_JPEG_BASE64,
        width: 1,
        height: 1,
        active_window: 'Visual Studio Code - main.cpp',
      },
    });

    agent1.send({
      type: 'network_alert',
      data: { detail: 'New adapter detected: USB Tethering (192.168.42.12)' },
    });

    agent1.send({
      type: 'offline_sync',
      data: {
        events: [
          {
            type: 'git_activity',
            timestamp: Date.now() - 10000,
            data: { command: 'push', full_cli: 'git push origin main', repo_url: 'https://github.com/example/repo.git' },
          },
        ],
      },
    });
    const syncAck = await agent1.waitForMessage((m) => m.type === 'sync_ack');
    assert.strictEqual(syncAck.data.count, 1);

    await sleep(80);

    const trafficAll = await (await fetch(`${baseUrl}/api/machines/${id1}/traffic-logs`)).json();
    assert.strictEqual(trafficAll.logs.length, 2);
    const enriched = trafficAll.logs.find((l) => l.remote_ip === '140.82.121.4');
    assert.strictEqual(enriched.domain, 'github.com', 'Traffic must be enriched with DNS cache domain');

    const trafficLarge = await (
      await fetch(`${baseUrl}/api/machines/${id1}/traffic-logs?minBytes=512000`)
    ).json();
    assert.strictEqual(trafficLarge.logs.length, 1);
    assert.strictEqual(trafficLarge.logs[0].domain, 'chatgpt.com');

    const gitAll = await (await fetch(`${baseUrl}/api/machines/${id1}/git-logs`)).json();
    assert.strictEqual(gitAll.logs.length, 3);
    const gitRemote = await (await fetch(`${baseUrl}/api/machines/${id1}/git-logs?type=remote`)).json();
    assert.strictEqual(gitRemote.logs.length, 2);
    const gitLocal = await (await fetch(`${baseUrl}/api/machines/${id1}/git-logs?type=local`)).json();
    assert.strictEqual(gitLocal.logs.length, 1);

    const shotRes = await fetch(`${baseUrl}/api/machines/${id1}/screenshot`);
    assert.strictEqual(shotRes.status, 200);
    assert.ok(shotRes.headers.get('content-type').includes('image/jpeg'));
    const shotBuf = Buffer.from(await shotRes.arrayBuffer());
    assert.ok(shotBuf.length > 0);
    console.log('[PASS] 6. Traffic DNS enrichment, Git filter, Screenshot, Network Alert & Offline Sync');

    // 7. Socket.io UI client (no upgrade conflict with /ws/agent) & Live View ref counting
    uiSocket = ioClient(baseUrl, { transports: ['websocket'] });
    const initState = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Socket.io state:init timeout')), 3000);
      uiSocket.once('state:init', (state) => {
        clearTimeout(t);
        resolve(state);
      });
    });
    assert.strictEqual(initState.setup.rosterLocked, true);
    assert.strictEqual(initState.machines.length, 2);

    const liveOnPromise = agent1.waitForMessage((m) => m.type === 'live_view');
    uiSocket.emit('liveview:start', { machineId: id1 });
    const liveOn = await liveOnPromise;
    assert.strictEqual(liveOn.data.enabled, true);

    const liveOffPromise = agent1.waitForMessage((m) => m.type === 'live_view');
    uiSocket.disconnect();
    const liveOff = await liveOffPromise;
    assert.strictEqual(liveOff.data.enabled, false);
    console.log('[PASS] 7. Socket.io coexistence & Live View ref counting');

    // 8. Watchdog 2-tier disconnect (ONLINE -> DROPPED -> DISCONNECTED) & Acknowledge
    // Keep agent3 alive while agent1 goes silent
    const hbTimer = setInterval(() => {
      if (agent3 && agent3.ws.readyState === WebSocket.OPEN) {
        agent3.send({ type: 'heartbeat', data: {} });
      }
    }, 150);

    await sleep(450);
    const droppedMachine = (await (await fetch(`${baseUrl}/api/machines/${id1}`)).json()).machine;
    assert.strictEqual(droppedMachine.status, 'DROPPED', `Expected DROPPED, got ${droppedMachine.status}`);

    await sleep(500);
    clearInterval(hbTimer);

    const discMachine = (await (await fetch(`${baseUrl}/api/machines/${id1}`)).json()).machine;
    assert.strictEqual(discMachine.status, 'DISCONNECTED', `Expected DISCONNECTED, got ${discMachine.status}`);
    assert.strictEqual(discMachine.needs_ack, 1);

    const connLogs = (await (await fetch(`${baseUrl}/api/machines/${id1}/connection-logs`)).json()).logs;
    const eventTypes = new Set(connLogs.map((l) => l.event_type));
    assert.ok(eventTypes.has('CONNECT'), 'Missing CONNECT log');
    assert.ok(eventTypes.has('DROP'), 'Missing DROP log');
    assert.ok(eventTypes.has('DISCONNECT'), 'Missing DISCONNECT log');
    assert.ok(eventTypes.has('NETWORK_CHANGE'), 'Missing NETWORK_CHANGE log');

    const ackRes = await fetch(`${baseUrl}/api/machines/${id1}/acknowledge`, { method: 'POST' });
    assert.strictEqual(ackRes.status, 200);
    const acked = (await ackRes.json()).machine;
    assert.strictEqual(acked.needs_ack, 0);
    assert.strictEqual(acked.network_alert, 0);
    console.log('[PASS] 8. Watchdog 2-tier disconnect (DROPPED -> DISCONNECTED) & Acknowledge');

    console.log('\nALL PHASE 1 SMOKE TESTS PASSED SUCCESSFULLY!');
  } finally {
    if (uiSocket) uiSocket.disconnect();
    if (agent1) await agent1.close().catch(() => {});
    if (agent2) await agent2.close().catch(() => {});
    if (agent3) await agent3.close().catch(() => {});
    await master.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('\n[FAIL] Phase 1 smoke test failed:', err);
  process.exit(1);
});
