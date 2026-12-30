'use strict';

const { WebSocketServer } = require('ws');
const { normalizeIp } = require('../config');
const { isIpInSubnet } = require('./networkScanner');

const REMOTE_GIT_COMMANDS = new Set([
  'clone',
  'push',
  'pull',
  'fetch',
  'ls-remote',
  'ssh',
  'submodule',
]);

function isLocalhostIp(ip) {
  return ip === '127.0.0.1' || ip === '::1';
}

function classifyGitRemote(entry) {
  if (typeof entry.is_remote === 'boolean') return entry.is_remote;
  if (typeof entry.is_remote === 'number') return entry.is_remote === 1;
  const cmd = String(entry.command || '').trim().toLowerCase();
  if (REMOTE_GIT_COMMANDS.has(cmd)) return true;
  if (entry.repo_url && String(entry.repo_url).trim() !== '') return true;
  const cli = String(entry.full_cli || '').toLowerCase();
  if (/\b(clone|push|pull|fetch|ls-remote)\b/.test(cli)) return true;
  if (cli.includes('git-remote-https') || /\bssh(\.exe)?\b/.test(cli)) return true;
  return false;
}

function createAgentGateway({
  httpServer,
  repos,
  dnsServer,
  screenshotStore,
  socketHub,
  config,
}) {
  const wss = new WebSocketServer({ noServer: true });

  // machineId -> WebSocket
  const activeSockets = new Map();
  // machineId -> timestamp of last thumbnail broadcast
  const lastThumbBroadcast = new Map();

  function sendJson(ws, payload) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function sendToMachine(machineId, payload) {
    const ws = activeSockets.get(Number(machineId));
    return sendJson(ws, payload);
  }

  function setLiveView(machineId, enabled, fps = 2) {
    return sendToMachine(machineId, {
      type: 'live_view',
      timestamp: Date.now(),
      data: {
        enabled: Boolean(enabled),
        fps: enabled ? Number(fps) || 2 : 0,
      },
    });
  }

  function disconnectMachine(machineId, code = 4003, reason = 'Blocked by administrator') {
    const id = Number(machineId);
    const ws = activeSockets.get(id);
    if (!ws) return false;
    sendJson(ws, { type: 'blocked', timestamp: Date.now(), data: { reason } });
    try {
      ws.close(code, reason);
    } catch {}
    activeSockets.delete(id);
    return true;
  }

  function getConnectedCount() {
    return activeSockets.size;
  }

  function processTrafficEntries(machine, rawEntries, fallbackTs) {
    const entries = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
    if (entries.length === 0) return [];

    const enriched = entries.map((e) => {
      const remoteIp = normalizeIp(e.remote_ip || '');
      const domain =
        e.domain && String(e.domain).trim()
          ? String(e.domain).trim().toLowerCase()
          : dnsServer.resolveIpToDomain(remoteIp, machine.ip_address);

      return {
        machine_id: machine.id,
        process_name: String(e.process_name || 'unknown'),
        remote_ip: remoteIp,
        remote_port: Number(e.remote_port) || 0,
        domain,
        bytes_download: Math.max(0, Number(e.bytes_download) || 0),
        bytes_upload: Math.max(0, Number(e.bytes_upload) || 0),
        timestamp: Number(e.timestamp) || fallbackTs,
      };
    });

    const inserted = repos.insertTrafficLogs(enriched);
    socketHub.emitToInspector(machine.id, 'traffic:new', inserted);
    return inserted;
  }

  function processGitEntries(machine, rawEntries, fallbackTs) {
    const entries = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
    if (entries.length === 0) return [];

    const normalized = entries.map((e) => ({
      machine_id: machine.id,
      command: String(e.command || '').trim(),
      full_cli: String(e.full_cli || '').trim(),
      repo_url: String(e.repo_url || '').trim(),
      is_remote: classifyGitRemote(e) ? 1 : 0,
      timestamp: Number(e.timestamp) || fallbackTs,
    }));

    const inserted = repos.insertGitLogs(normalized);
    socketHub.emitToInspector(machine.id, 'git:new', inserted);
    return inserted;
  }

  function handleNetworkAlert(machine, data, ts) {
    const detail = String(
      data?.detail || data?.message || 'Unauthorized network adapter or gateway detected'
    );
    const updated = repos.markNetworkAlert(machine.id, detail);
    const log = repos.insertConnectionLog({
      machine_id: machine.id,
      event_type: 'NETWORK_CHANGE',
      detail,
      timestamp: ts,
    });
    socketHub.emitToInspector(machine.id, 'connection:new', log);
    socketHub.broadcastMachineUpdate(updated);
    socketHub.broadcastCriticalAlert({
      level: 'CRITICAL',
      eventType: 'NETWORK_CHANGE',
      machineId: updated.id,
      machineName: updated.custom_name || updated.hostname,
      ip: updated.ip_address,
      detail,
      timestamp: ts,
    });
    return updated;
  }

  function handleDisconnectEvent(machine, data, ts) {
    const reason = String(data?.reason || data?.detail || 'AGENT_DISCONNECT');
    const detail = data?.detail ? `${reason}: ${data.detail}` : reason;
    const isRegistered = machine.role === 'REGISTERED';
    const updated = repos.markDisconnected(machine.id, reason, ts, isRegistered);
    const log = repos.insertConnectionLog({
      machine_id: machine.id,
      event_type: 'DISCONNECT',
      detail,
      timestamp: ts,
    });
    socketHub.emitToInspector(machine.id, 'connection:new', log);
    socketHub.broadcastMachineUpdate(updated);
    if (isRegistered) {
      socketHub.broadcastMachineEvent('machine:disconnected', {
        machine: updated,
        reason,
        timestamp: ts,
      });
      socketHub.broadcastCriticalAlert({
        level: 'CRITICAL',
        eventType: 'DISCONNECT',
        machineId: updated.id,
        machineName: updated.custom_name || updated.hostname,
        ip: updated.ip_address,
        detail,
        timestamp: ts,
      });
    }
    return updated;
  }

  function handleUpgrade(req, socket, head) {
    let pathname = '';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = parsed.pathname;
    } catch {
      return;
    }

    // Only handle /ws/agent so Socket.io upgrades on /socket.io/ remain untouched.
    if (pathname !== '/ws/agent') {
      return;
    }

    const clientIp = normalizeIp(req.socket?.remoteAddress || '');
    const selectedNetwork = repos.getSelectedNetwork();

    if (selectedNetwork && selectedNetwork.ip && selectedNetwork.netmask) {
      const allowedBySubnet = isIpInSubnet(
        clientIp,
        selectedNetwork.ip,
        selectedNetwork.netmask
      );
      const allowedByLocalhost = config.allowLocalhostAgent && isLocalhostIp(clientIp);
      if (!allowedBySubnet && !allowedByLocalhost) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, clientIp);
    });
  }

  httpServer.on('upgrade', handleUpgrade);

  wss.on('connection', (ws, _req, clientIp) => {
    let machineId = null;
    ws.isAlive = true;

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', data: { message: 'Invalid JSON payload' } });
        return;
      }

      const type = String(msg?.type || '');
      const msgTs = Number(msg?.timestamp) || Date.now();
      const data = msg?.data || {};

      if (type === 'register') {
        if (!data.mac_address) {
          sendJson(ws, { type: 'error', data: { message: 'mac_address is required' } });
          return;
        }

        const result = repos.upsertMachineOnRegister(
          {
            mac_address: data.mac_address,
            machine_uuid: data.machine_uuid,
            hostname: data.hostname,
            custom_name: data.custom_name,
            ip_address: data.ip_address || clientIp,
            active_window: data.active_window,
          },
          Date.now()
        );

        if (result.blocked) {
          sendJson(ws, {
            type: 'blocked',
            timestamp: Date.now(),
            data: { reason: 'Machine is blocked by administrator' },
          });
          ws.close(4003, 'Blocked');
          return;
        }

        machineId = result.machine.id;
        const prevSocket = activeSockets.get(machineId);
        if (prevSocket && prevSocket !== ws) {
          try {
            prevSocket.close(4000, 'Replaced by new agent connection');
          } catch {}
        }
        activeSockets.set(machineId, ws);

        const connectLog = repos.insertConnectionLog({
          machine_id: machineId,
          event_type: 'CONNECT',
          detail: result.isNew
            ? `Initial registration from ${result.machine.ip_address}`
            : `Connected (${result.previousStatus || 'UNKNOWN'} -> ONLINE) from ${result.machine.ip_address}`,
          timestamp: Date.now(),
        });

        sendJson(ws, {
          type: 'registered',
          timestamp: Date.now(),
          data: {
            machine_id: result.machine.id,
            role: result.machine.role,
            custom_name: result.machine.custom_name,
            competition_network: repos.getSelectedNetwork(),
            config: {
              heartbeat_interval_ms: 2000,
              screenshot_interval_ms: 6000,
              network_check_interval_ms: 5000,
              dns_port: Number(repos.getSetting('dns_port', config.dnsPort)) || config.dnsPort,
            },
          },
        });

        socketHub.emitToInspector(machineId, 'connection:new', connectLog);
        if (result.machine.role === 'UNREGISTERED') {
          socketHub.broadcastUnregisteredUpdate(result.machine);
        } else {
          socketHub.broadcastMachineUpdate(result.machine);
        }

        // If an inspector already has Live View open for this machine, re-enable it.
        if (socketHub.hasLiveViewers(machineId)) {
          setLiveView(machineId, true, 2);
        }
        return;
      }

      if (!machineId) {
        sendJson(ws, { type: 'error', data: { message: 'Must register first' } });
        return;
      }

      const machine = repos.getMachineById(machineId);
      if (!machine) {
        ws.close(4004, 'Machine record not found');
        return;
      }
      if (machine.role === 'BLOCKED') {
        sendJson(ws, { type: 'blocked', data: { reason: 'Machine is blocked' } });
        ws.close(4003, 'Blocked');
        return;
      }

      if (type === 'heartbeat') {
        const now = Date.now();
        const prevStatus = machine.status;
        const prevWindow = machine.active_window;
        const updated = repos.updateHeartbeat(
          machineId,
          {
            ip_address: data.ip_address || clientIp,
            ...(data.active_window !== undefined ? { active_window: data.active_window } : {}),
          },
          now
        );

        if (prevStatus !== 'ONLINE') {
          const log = repos.insertConnectionLog({
            machine_id: machineId,
            event_type: 'CONNECT',
            detail: `Reconnected (${prevStatus} -> ONLINE)`,
            timestamp: now,
          });
          socketHub.emitToInspector(machineId, 'connection:new', log);
        }

        if (
          data.active_window &&
          String(data.active_window).trim() !== '' &&
          String(data.active_window) !== prevWindow
        ) {
          const winLog = repos.insertWindowLog({
            machine_id: machineId,
            window_title: String(data.active_window),
            process_name: String(data.active_process || ''),
            timestamp: msgTs,
          });
          socketHub.emitToInspector(machineId, 'window:new', winLog);
        }

        socketHub.broadcastMachineUpdate(updated);
        return;
      }

      if (type === 'traffic') {
        const entries = data.entries || (data.remote_ip ? [data] : []);
        processTrafficEntries(machine, entries, msgTs);
        return;
      }

      if (type === 'git_activity') {
        const entries = data.entries || (data.command || data.full_cli ? [data] : []);
        processGitEntries(machine, entries, msgTs);
        return;
      }

      if (type === 'screenshot') {
        const frame = screenshotStore.set(machineId, {
          base64: data.image || data.base64 || data.data || '',
          width: data.width,
          height: data.height,
          activeWindow: data.active_window || machine.active_window,
          updatedAt: msgTs,
        });
        if (!frame) return;

        const now = Date.now();
        const lastThumb = lastThumbBroadcast.get(machineId) || 0;
        const shouldSendThumb = now - lastThumb >= config.screenshotThumbThrottleMs;
        if (shouldSendThumb) {
          lastThumbBroadcast.set(machineId, now);
        }

        socketHub.emitScreenshot(
          machineId,
          {
            machineId,
            base64: frame.base64,
            width: frame.width,
            height: frame.height,
            activeWindow: frame.activeWindow,
            updatedAt: frame.updatedAt,
          },
          shouldSendThumb
        );
        return;
      }

      if (type === 'network_alert') {
        handleNetworkAlert(machine, data, msgTs);
        return;
      }

      if (type === 'disconnect_event') {
        handleDisconnectEvent(machine, data, msgTs);
        return;
      }

      if (type === 'offline_sync') {
        const events = Array.isArray(data.events) ? [...data.events] : [];
        events.sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));

        let processedCount = 0;
        for (const ev of events) {
          const evType = String(ev?.type || '');
          const evTs = Number(ev?.timestamp) || msgTs;
          const evData = ev?.data || {};
          if (evType === 'traffic') {
            const entries = evData.entries || (evData.remote_ip ? [evData] : []);
            processTrafficEntries(machine, entries, evTs);
            processedCount++;
          } else if (evType === 'git_activity') {
            const entries = evData.entries || (evData.command || evData.full_cli ? [evData] : []);
            processGitEntries(machine, entries, evTs);
            processedCount++;
          } else if (evType === 'network_alert') {
            handleNetworkAlert(machine, evData, evTs);
            processedCount++;
          } else if (evType === 'disconnect_event') {
            handleDisconnectEvent(machine, evData, evTs);
            processedCount++;
          } else if (evType === 'window_log') {
            const winLog = repos.insertWindowLog({
              machine_id: machineId,
              window_title: String(evData.window_title || evData.active_window || ''),
              process_name: String(evData.process_name || ''),
              timestamp: evTs,
            });
            socketHub.emitToInspector(machineId, 'window:new', winLog);
            processedCount++;
          } else if (evType === 'connection_log') {
            const allowedTypes = new Set(['CONNECT', 'DROP', 'DISCONNECT', 'NETWORK_CHANGE']);
            const cType = allowedTypes.has(evData.event_type) ? evData.event_type : 'DROP';
            const cLog = repos.insertConnectionLog({
              machine_id: machineId,
              event_type: cType,
              detail: `[SYNC] ${evData.detail || ''}`.trim(),
              timestamp: evTs,
            });
            socketHub.emitToInspector(machineId, 'connection:new', cLog);
            processedCount++;
          }
        }

        sendJson(ws, {
          type: 'sync_ack',
          timestamp: Date.now(),
          data: { count: processedCount },
        });
      }
    });

    ws.on('close', () => {
      if (machineId !== null && activeSockets.get(machineId) === ws) {
        activeSockets.delete(machineId);
      }
    });

    ws.on('error', () => {
      if (machineId !== null && activeSockets.get(machineId) === ws) {
        activeSockets.delete(machineId);
      }
    });
  });

  function close() {
    httpServer.removeListener('upgrade', handleUpgrade);
    for (const ws of activeSockets.values()) {
      try {
        ws.terminate();
      } catch {}
    }
    activeSockets.clear();
    return new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    sendToMachine,
    setLiveView,
    disconnectMachine,
    getConnectedCount,
    close,
  };
}

module.exports = {
  createAgentGateway,
};
