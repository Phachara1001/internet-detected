'use strict';

const { normalizeIp, normalizeMac } = require('../config');

function createRepositories(db) {
  // --- Settings ---
  const stmtGetSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
  const stmtSetSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const stmtGetAllSettings = db.prepare('SELECT key, value FROM settings');

  // --- Machines ---
  const stmtGetMachineById = db.prepare('SELECT * FROM machines WHERE id = ?');
  const stmtGetMachineByMac = db.prepare('SELECT * FROM machines WHERE mac_address = ?');
  const stmtGetMachineByUuid = db.prepare('SELECT * FROM machines WHERE machine_uuid = ?');
  const stmtGetMachineByIp = db.prepare(
    'SELECT * FROM machines WHERE ip_address = ? ORDER BY last_seen DESC LIMIT 1'
  );

  const stmtInsertMachine = db.prepare(`
    INSERT INTO machines (
      mac_address, machine_uuid, hostname, custom_name, ip_address,
      role, status, last_seen, active_window, disconnect_reason,
      needs_ack, dropped_since, network_alert, network_alert_detail,
      ignored, created_at
    ) VALUES (
      @mac_address, @machine_uuid, @hostname, @custom_name, @ip_address,
      @role, 'ONLINE', @last_seen, @active_window, '',
      0, NULL, 0, '',
      0, @created_at
    )
  `);

  const stmtUpdateMachineRegister = db.prepare(`
    UPDATE machines
    SET machine_uuid = @machine_uuid,
        hostname = @hostname,
        ip_address = @ip_address,
        status = 'ONLINE',
        last_seen = @last_seen,
        dropped_since = NULL,
        disconnect_reason = '',
        active_window = CASE WHEN @active_window != '' THEN @active_window ELSE active_window END
    WHERE id = @id
  `);

  const stmtUpdateHeartbeat = db.prepare(`
    UPDATE machines
    SET status = 'ONLINE',
        last_seen = @last_seen,
        dropped_since = NULL,
        disconnect_reason = '',
        ip_address = CASE WHEN @ip_address != '' THEN @ip_address ELSE ip_address END,
        active_window = CASE WHEN @has_window = 1 THEN @active_window ELSE active_window END
    WHERE id = @id
  `);

  const stmtUpdateMachineName = db.prepare(
    'UPDATE machines SET custom_name = ? WHERE id = ?'
  );

  const stmtSetMachineRole = db.prepare(`
    UPDATE machines
    SET role = @role,
        custom_name = CASE WHEN @has_custom_name = 1 THEN @custom_name ELSE custom_name END,
        ignored = CASE WHEN @role = 'REGISTERED' THEN 0 ELSE ignored END
    WHERE id = @id
  `);

  const stmtSetMachineIgnored = db.prepare(
    'UPDATE machines SET ignored = ? WHERE id = ?'
  );

  const stmtMarkDropped = db.prepare(`
    UPDATE machines
    SET status = 'DROPPED',
        dropped_since = COALESCE(dropped_since, @dropped_since)
    WHERE id = @id
  `);

  const stmtMarkDisconnected = db.prepare(`
    UPDATE machines
    SET status = 'DISCONNECTED',
        disconnect_reason = @reason,
        needs_ack = @needs_ack,
        dropped_since = COALESCE(dropped_since, @dropped_since)
    WHERE id = @id
  `);

  const stmtMarkNetworkAlert = db.prepare(`
    UPDATE machines
    SET network_alert = 1,
        network_alert_detail = @detail,
        needs_ack = 1
    WHERE id = @id
  `);

  const stmtAcknowledgeMachine = db.prepare(`
    UPDATE machines
    SET needs_ack = 0,
        network_alert = 0,
        network_alert_detail = ''
    WHERE id = ?
  `);

  const stmtDeleteMachine = db.prepare('DELETE FROM machines WHERE id = ?');

  // --- Logs ---
  const stmtInsertConnectionLog = db.prepare(`
    INSERT INTO connection_logs (machine_id, event_type, detail, timestamp)
    VALUES (@machine_id, @event_type, @detail, @timestamp)
  `);

  const stmtInsertTrafficLog = db.prepare(`
    INSERT INTO traffic_logs (
      machine_id, process_name, remote_ip, remote_port,
      domain, bytes_download, bytes_upload, timestamp
    ) VALUES (
      @machine_id, @process_name, @remote_ip, @remote_port,
      @domain, @bytes_download, @bytes_upload, @timestamp
    )
  `);

  const stmtInsertGitLog = db.prepare(`
    INSERT INTO git_logs (
      machine_id, command, full_cli, repo_url, is_remote, timestamp
    ) VALUES (
      @machine_id, @command, @full_cli, @repo_url, @is_remote, @timestamp
    )
  `);

  const stmtInsertDnsLog = db.prepare(`
    INSERT INTO dns_logs (
      machine_id, client_ip, domain, resolved_ips, query_type, timestamp
    ) VALUES (
      @machine_id, @client_ip, @domain, @resolved_ips, @query_type, @timestamp
    )
  `);

  const stmtInsertWindowLog = db.prepare(`
    INSERT INTO window_logs (machine_id, window_title, process_name, timestamp)
    VALUES (@machine_id, @window_title, @process_name, @timestamp)
  `);

  // --- Settings methods ---
  function getSetting(key, fallback = null) {
    const row = stmtGetSetting.get(key);
    return row ? row.value : fallback;
  }

  function setSetting(key, value) {
    stmtSetSetting.run(key, String(value));
  }

  function getAllSettings() {
    const rows = stmtGetAllSettings.all();
    const out = {};
    for (const r of rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  function isRosterLocked() {
    return getSetting('roster_locked', '0') === '1';
  }

  function getSelectedNetwork() {
    const raw = getSetting('selected_network', '');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  // --- Machine methods ---
  function listMachines({ role, includeIgnored = false } = {}) {
    const clauses = [];
    const params = [];

    if (role && role !== 'ALL') {
      clauses.push('role = ?');
      params.push(role);
    }
    if (!includeIgnored && role === 'UNREGISTERED') {
      clauses.push('ignored = 0');
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `SELECT * FROM machines ${whereSql} ORDER BY CASE WHEN custom_name != '' THEN custom_name ELSE hostname END COLLATE NOCASE ASC, id ASC`;
    return db.prepare(sql).all(...params);
  }

  function getMachineById(id) {
    return stmtGetMachineById.get(Number(id)) || null;
  }

  function getMachineByMac(mac) {
    const normalized = normalizeMac(mac);
    if (!normalized) return null;
    return stmtGetMachineByMac.get(normalized) || null;
  }

  function getMachineByUuid(uuid) {
    if (!uuid) return null;
    return stmtGetMachineByUuid.get(String(uuid).trim()) || null;
  }

  function getMachineByIp(ip) {
    const normalized = normalizeIp(ip);
    if (!normalized) return null;
    return stmtGetMachineByIp.get(normalized) || null;
  }

  function upsertMachineOnRegister(payload, now = Date.now()) {
    const mac = normalizeMac(payload.mac_address);
    const uuid = String(payload.machine_uuid || mac).trim();
    const hostname = String(payload.hostname || 'UNKNOWN-HOST').trim();
    const ip = normalizeIp(payload.ip_address);
    const activeWindow = String(payload.active_window || '');

    let existing = getMachineByMac(mac);
    if (!existing && uuid) {
      existing = getMachineByUuid(uuid);
    }

    if (existing) {
      if (existing.role === 'BLOCKED') {
        return { machine: existing, isNew: false, blocked: true, previousStatus: existing.status };
      }

      const previousStatus = existing.status;
      stmtUpdateMachineRegister.run({
        id: existing.id,
        machine_uuid: uuid || existing.machine_uuid,
        hostname,
        ip_address: ip || existing.ip_address,
        last_seen: now,
        active_window: activeWindow,
      });

      const updated = getMachineById(existing.id);
      return { machine: updated, isNew: false, blocked: false, previousStatus };
    }

    const customName = String(payload.custom_name || '').trim();
    const info = stmtInsertMachine.run({
      mac_address: mac,
      machine_uuid: uuid,
      hostname,
      custom_name: customName,
      ip_address: ip,
      role: 'UNREGISTERED',
      last_seen: now,
      active_window: activeWindow,
      created_at: now,
    });

    const created = getMachineById(info.lastInsertRowid);
    return { machine: created, isNew: true, blocked: false, previousStatus: null };
  }

  function updateHeartbeat(id, data = {}, now = Date.now()) {
    const hasWindow = Object.prototype.hasOwnProperty.call(data, 'active_window');
    stmtUpdateHeartbeat.run({
      id: Number(id),
      last_seen: now,
      ip_address: normalizeIp(data.ip_address || ''),
      has_window: hasWindow ? 1 : 0,
      active_window: hasWindow ? String(data.active_window || '') : '',
    });
    return getMachineById(id);
  }

  function updateMachineName(id, customName) {
    stmtUpdateMachineName.run(String(customName || '').trim(), Number(id));
    return getMachineById(id);
  }

  function setMachineRole(id, role, customName) {
    const hasCustomName = customName !== undefined && customName !== null;
    stmtSetMachineRole.run({
      id: Number(id),
      role,
      has_custom_name: hasCustomName ? 1 : 0,
      custom_name: hasCustomName ? String(customName).trim() : '',
    });
    return getMachineById(id);
  }

  function setMachineIgnored(id, ignored) {
    stmtSetMachineIgnored.run(ignored ? 1 : 0, Number(id));
    return getMachineById(id);
  }

  function markDropped(id, droppedSince = Date.now()) {
    stmtMarkDropped.run({ id: Number(id), dropped_since: droppedSince });
    return getMachineById(id);
  }

  function markDisconnected(id, reason = 'HEARTBEAT_TIMEOUT', droppedSince = Date.now(), needsAck = true) {
    stmtMarkDisconnected.run({
      id: Number(id),
      reason: String(reason || 'HEARTBEAT_TIMEOUT'),
      dropped_since: droppedSince,
      needs_ack: needsAck ? 1 : 0,
    });
    return getMachineById(id);
  }

  function markNetworkAlert(id, detail) {
    stmtMarkNetworkAlert.run({
      id: Number(id),
      detail: String(detail || 'Unauthorized network adapter change'),
    });
    return getMachineById(id);
  }

  function acknowledgeMachine(id) {
    stmtAcknowledgeMachine.run(Number(id));
    return getMachineById(id);
  }

  const lockRosterTx = db.transaction(({ machineIds, customNames } = {}) => {
    if (customNames && typeof customNames === 'object') {
      for (const [idStr, name] of Object.entries(customNames)) {
        const id = Number(idStr);
        if (Number.isInteger(id) && id > 0) {
          stmtUpdateMachineName.run(String(name || '').trim(), id);
        }
      }
    }

    if (Array.isArray(machineIds) && machineIds.length > 0) {
      const promoteStmt = db.prepare(
        "UPDATE machines SET role = 'REGISTERED', ignored = 0 WHERE id = ? AND role != 'BLOCKED'"
      );
      for (const id of machineIds) {
        promoteStmt.run(Number(id));
      }
    } else if (machineIds === undefined || machineIds === null) {
      db.prepare(
        "UPDATE machines SET role = 'REGISTERED', ignored = 0 WHERE role = 'UNREGISTERED' AND ignored = 0"
      ).run();
    }

    stmtSetSetting.run('roster_locked', '1');
    stmtSetSetting.run('setup_completed', '1');
  });

  function lockRoster(options = {}) {
    lockRosterTx(options);
    return {
      registered: listMachines({ role: 'REGISTERED' }),
      unregistered: listMachines({ role: 'UNREGISTERED', includeIgnored: false }),
      blocked: listMachines({ role: 'BLOCKED' }),
    };
  }

  function deleteMachine(id) {
    const info = stmtDeleteMachine.run(Number(id));
    return info.changes > 0;
  }

  // --- Log methods ---
  function insertConnectionLog({ machine_id, event_type, detail = '', timestamp = Date.now() }) {
    const info = stmtInsertConnectionLog.run({
      machine_id: Number(machine_id),
      event_type,
      detail: String(detail || ''),
      timestamp: Number(timestamp),
    });
    return {
      id: Number(info.lastInsertRowid),
      machine_id: Number(machine_id),
      event_type,
      detail: String(detail || ''),
      timestamp: Number(timestamp),
    };
  }

  function getConnectionLogs(machineId, { limit = 200, eventType } = {}) {
    const clauses = ['machine_id = ?'];
    const params = [Number(machineId)];
    if (eventType) {
      clauses.push('event_type = ?');
      params.push(eventType);
    }
    params.push(Math.min(Math.max(Number(limit) || 200, 1), 2000));
    return db
      .prepare(
        `SELECT * FROM connection_logs WHERE ${clauses.join(' AND ')} ORDER BY timestamp DESC, id DESC LIMIT ?`
      )
      .all(...params);
  }

  const insertTrafficBatchTx = db.transaction((entries) => {
    const inserted = [];
    for (const entry of entries) {
      const row = {
        machine_id: Number(entry.machine_id),
        process_name: String(entry.process_name || 'unknown'),
        remote_ip: normalizeIp(entry.remote_ip || ''),
        remote_port: Number(entry.remote_port) || 0,
        domain: String(entry.domain || ''),
        bytes_download: Math.max(0, Number(entry.bytes_download) || 0),
        bytes_upload: Math.max(0, Number(entry.bytes_upload) || 0),
        timestamp: Number(entry.timestamp) || Date.now(),
      };
      const info = stmtInsertTrafficLog.run(row);
      inserted.push({ id: Number(info.lastInsertRowid), ...row });
    }
    return inserted;
  });

  function insertTrafficLogs(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    return insertTrafficBatchTx(entries);
  }

  function getTrafficLogs(machineId, { limit = 200, minBytes = 0, search = '' } = {}) {
    const clauses = ['machine_id = ?'];
    const params = [Number(machineId)];

    const minB = Number(minBytes) || 0;
    if (minB > 0) {
      clauses.push('(bytes_download + bytes_upload) >= ?');
      params.push(minB);
    }

    const q = String(search || '').trim();
    if (q) {
      clauses.push('(process_name LIKE ? OR remote_ip LIKE ? OR domain LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }

    params.push(Math.min(Math.max(Number(limit) || 200, 1), 2000));
    return db
      .prepare(
        `SELECT * FROM traffic_logs WHERE ${clauses.join(' AND ')} ORDER BY timestamp DESC, id DESC LIMIT ?`
      )
      .all(...params);
  }

  const insertGitBatchTx = db.transaction((entries) => {
    const inserted = [];
    for (const entry of entries) {
      const row = {
        machine_id: Number(entry.machine_id),
        command: String(entry.command || ''),
        full_cli: String(entry.full_cli || ''),
        repo_url: String(entry.repo_url || ''),
        is_remote: entry.is_remote ? 1 : 0,
        timestamp: Number(entry.timestamp) || Date.now(),
      };
      const info = stmtInsertGitLog.run(row);
      inserted.push({ id: Number(info.lastInsertRowid), ...row });
    }
    return inserted;
  });

  function insertGitLogs(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    return insertGitBatchTx(entries);
  }

  function getGitLogs(machineId, { limit = 200, type = 'all' } = {}) {
    const clauses = ['machine_id = ?'];
    const params = [Number(machineId)];

    if (type === 'remote') {
      clauses.push('is_remote = 1');
    } else if (type === 'local') {
      clauses.push('is_remote = 0');
    }

    params.push(Math.min(Math.max(Number(limit) || 200, 1), 2000));
    return db
      .prepare(
        `SELECT * FROM git_logs WHERE ${clauses.join(' AND ')} ORDER BY timestamp DESC, id DESC LIMIT ?`
      )
      .all(...params);
  }

  function insertDnsLog({
    machine_id = null,
    client_ip,
    domain,
    resolved_ips = '',
    query_type = 'A',
    timestamp = Date.now(),
  }) {
    const row = {
      machine_id: machine_id ? Number(machine_id) : null,
      client_ip: normalizeIp(client_ip),
      domain: String(domain || '').toLowerCase(),
      resolved_ips: Array.isArray(resolved_ips)
        ? resolved_ips.join(',')
        : String(resolved_ips || ''),
      query_type: String(query_type || 'A'),
      timestamp: Number(timestamp),
    };
    const info = stmtInsertDnsLog.run(row);
    return { id: Number(info.lastInsertRowid), ...row };
  }

  function getDnsLogs({ machineId, limit = 200, search = '' } = {}) {
    const clauses = [];
    const params = [];

    if (machineId !== undefined && machineId !== null && machineId !== '') {
      const m = getMachineById(machineId);
      if (m && m.ip_address) {
        clauses.push('(machine_id = ? OR client_ip = ?)');
        params.push(Number(machineId), m.ip_address);
      } else {
        clauses.push('machine_id = ?');
        params.push(Number(machineId));
      }
    }

    const q = String(search || '').trim();
    if (q) {
      clauses.push('(domain LIKE ? OR client_ip LIKE ? OR resolved_ips LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.min(Math.max(Number(limit) || 200, 1), 2000));
    return db
      .prepare(
        `SELECT * FROM dns_logs ${whereSql} ORDER BY timestamp DESC, id DESC LIMIT ?`
      )
      .all(...params);
  }

  function insertWindowLog({ machine_id, window_title, process_name = '', timestamp = Date.now() }) {
    const row = {
      machine_id: Number(machine_id),
      window_title: String(window_title || ''),
      process_name: String(process_name || ''),
      timestamp: Number(timestamp),
    };
    const info = stmtInsertWindowLog.run(row);
    return { id: Number(info.lastInsertRowid), ...row };
  }

  function getWindowLogs(machineId, { limit = 200 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 200, 1), 2000);
    return db
      .prepare(
        'SELECT * FROM window_logs WHERE machine_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?'
      )
      .all(Number(machineId), lim);
  }

  return {
    getSetting,
    setSetting,
    getAllSettings,
    isRosterLocked,
    getSelectedNetwork,
    listMachines,
    getMachineById,
    getMachineByMac,
    getMachineByUuid,
    getMachineByIp,
    upsertMachineOnRegister,
    updateHeartbeat,
    updateMachineName,
    setMachineRole,
    setMachineIgnored,
    markDropped,
    markDisconnected,
    markNetworkAlert,
    acknowledgeMachine,
    lockRoster,
    deleteMachine,
    insertConnectionLog,
    getConnectionLogs,
    insertTrafficLogs,
    getTrafficLogs,
    insertGitLogs,
    getGitLogs,
    insertDnsLog,
    getDnsLogs,
    insertWindowLog,
    getWindowLogs,
  };
}

module.exports = {
  createRepositories,
};
