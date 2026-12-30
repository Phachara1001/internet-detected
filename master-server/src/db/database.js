'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { initSeaRuntime } = require('../seaRuntime');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS machines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mac_address TEXT UNIQUE NOT NULL,
  machine_uuid TEXT NOT NULL,
  hostname TEXT NOT NULL,
  custom_name TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'UNREGISTERED' CHECK(role IN ('REGISTERED', 'UNREGISTERED', 'BLOCKED')),
  status TEXT NOT NULL DEFAULT 'ONLINE' CHECK(status IN ('ONLINE', 'DROPPED', 'DISCONNECTED')),
  last_seen INTEGER NOT NULL,
  active_window TEXT NOT NULL DEFAULT '',
  disconnect_reason TEXT NOT NULL DEFAULT '',
  needs_ack INTEGER NOT NULL DEFAULT 0,
  dropped_since INTEGER DEFAULT NULL,
  network_alert INTEGER NOT NULL DEFAULT 0,
  network_alert_detail TEXT NOT NULL DEFAULT '',
  ignored INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connection_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('CONNECT', 'DROP', 'DISCONNECT', 'NETWORK_CHANGE')),
  detail TEXT NOT NULL DEFAULT '',
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS traffic_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  process_name TEXT NOT NULL,
  remote_ip TEXT NOT NULL,
  remote_port INTEGER NOT NULL DEFAULT 0,
  domain TEXT NOT NULL DEFAULT '',
  bytes_download INTEGER NOT NULL DEFAULT 0,
  bytes_upload INTEGER NOT NULL DEFAULT 0,
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS git_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  command TEXT NOT NULL,
  full_cli TEXT NOT NULL,
  repo_url TEXT NOT NULL DEFAULT '',
  is_remote INTEGER NOT NULL DEFAULT 0,
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dns_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id INTEGER REFERENCES machines(id) ON DELETE SET NULL,
  client_ip TEXT NOT NULL,
  domain TEXT NOT NULL,
  resolved_ips TEXT NOT NULL DEFAULT '',
  query_type TEXT NOT NULL DEFAULT 'A',
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS window_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  window_title TEXT NOT NULL,
  process_name TEXT NOT NULL DEFAULT '',
  timestamp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_machines_ip ON machines(ip_address);
CREATE INDEX IF NOT EXISTS idx_machines_role ON machines(role);
CREATE INDEX IF NOT EXISTS idx_machines_uuid ON machines(machine_uuid);
CREATE INDEX IF NOT EXISTS idx_connection_logs_machine_ts ON connection_logs(machine_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_traffic_logs_machine_ts ON traffic_logs(machine_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_git_logs_machine_ts ON git_logs(machine_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_dns_logs_machine_ts ON dns_logs(machine_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_dns_logs_client_ip_ts ON dns_logs(client_ip, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_window_logs_machine_ts ON window_logs(machine_id, timestamp DESC);
`;

function initDatabase(dbPath, defaults = {}) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const seaRuntime = initSeaRuntime();
  const dbOptions = seaRuntime.nativeBinding
    ? { nativeBinding: seaRuntime.nativeBinding }
    : undefined;
  const db = new Database(dbPath, dbOptions);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA_SQL);

  const seedSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  const seedTx = db.transaction(() => {
    seedSetting.run('setup_completed', '0');
    seedSetting.run('roster_locked', '0');
    seedSetting.run('contest_name', defaults.contestName || 'LAN Coding Contest');
    seedSetting.run('upstream_dns', String(defaults.upstreamDns || '8.8.8.8'));
    seedSetting.run('dns_port', String(defaults.dnsPort || 53));
    seedSetting.run('selected_network', '');
  });
  seedTx();

  return db;
}

module.exports = {
  initDatabase,
};
