'use strict';

const path = require('path');
const dotenv = require('dotenv');
const { initSeaRuntime } = require('./seaRuntime');

const seaRuntime = initSeaRuntime();

const BASE_DIR =
  seaRuntime.isSea || process.pkg
    ? path.dirname(process.execPath)
    : path.resolve(__dirname, '..');

dotenv.config({ path: path.join(BASE_DIR, '.env') });

function normalizeIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return '';
  let ip = rawIp.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') {
    return '127.0.0.1';
  }
  return ip;
}

function normalizeMac(rawMac) {
  if (!rawMac || typeof rawMac !== 'string') return '';
  const cleaned = rawMac.trim().toUpperCase().replace(/-/g, ':');
  return cleaned;
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function getConfig(overrides = {}) {
  const dbPathRaw = overrides.dbPath ?? process.env.DB_PATH ?? './data/contest.db';
  const dbPath = path.isAbsolute(dbPathRaw) ? dbPathRaw : path.resolve(BASE_DIR, dbPathRaw);

  const staticUiRaw =
    overrides.staticUiDir ??
    process.env.STATIC_UI_DIR ??
    seaRuntime.staticUiDir ??
    path.resolve(BASE_DIR, '..', 'master-ui', 'dist');
  const staticUiDir = path.isAbsolute(staticUiRaw)
    ? staticUiRaw
    : path.resolve(BASE_DIR, staticUiRaw);

  return {
    baseDir: BASE_DIR,
    port: parseNumber(overrides.port ?? process.env.PORT, 3000),
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    dnsPort: parseNumber(overrides.dnsPort ?? process.env.DNS_PORT, 53),
    upstreamDns: overrides.upstreamDns ?? process.env.UPSTREAM_DNS ?? '8.8.8.8',
    fallbackDns: overrides.fallbackDns ?? process.env.FALLBACK_DNS ?? '1.1.1.1',
    discoveryPort: parseNumber(overrides.discoveryPort ?? process.env.DISCOVERY_PORT, 3001),
    enableDiscoveryBeacon: parseBoolean(
      overrides.enableDiscoveryBeacon ?? process.env.ENABLE_DISCOVERY_BEACON,
      true
    ),
    autoStartDns: parseBoolean(overrides.autoStartDns ?? process.env.AUTO_START_DNS, true),
    dbPath,
    staticUiDir,
    dropThresholdMs: parseNumber(
      overrides.dropThresholdMs ?? process.env.DROP_THRESHOLD_MS,
      5000
    ),
    disconnectThresholdMs: parseNumber(
      overrides.disconnectThresholdMs ?? process.env.DISCONNECT_THRESHOLD_MS,
      15000
    ),
    watchdogIntervalMs: parseNumber(
      overrides.watchdogIntervalMs ?? process.env.WATCHDOG_INTERVAL_MS,
      1000
    ),
    allowLocalhostAgent: parseBoolean(
      overrides.allowLocalhostAgent ?? process.env.ALLOW_LOCALHOST_AGENT,
      true
    ),
    screenshotThumbThrottleMs: parseNumber(
      overrides.screenshotThumbThrottleMs ?? process.env.SCREENSHOT_THUMB_THROTTLE_MS,
      4000
    ),
  };
}

module.exports = {
  BASE_DIR,
  getConfig,
  normalizeIp,
  normalizeMac,
};
