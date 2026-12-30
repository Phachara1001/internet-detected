'use strict';

const dgram = require('dgram');
const dnsPacket = require('dns-packet');
const { normalizeIp } = require('../config');

const MAX_CACHE_ENTRIES = 10000;
const DEDUP_WINDOW_MS = 2000;
const UPSTREAM_TIMEOUT_MS = 2500;

function createDnsServer({ repos, onQuery }) {
  let socket = null;
  let running = false;
  let bindIp = '';
  let port = 53;
  let upstreamDns = '8.8.8.8';
  let fallbackDns = '1.1.1.1';
  let lastError = null;
  let queryCount = 0;

  // remoteIp -> { domain, updatedAt }
  const globalIpToDomain = new Map();
  // `${clientIp}|${remoteIp}` -> { domain, updatedAt }
  const clientIpToDomain = new Map();
  // `${clientIp}|${domain}` -> timestamp for DB insert dedup
  const recentQueries = new Map();

  function pruneMapIfLarge(map) {
    if (map.size <= MAX_CACHE_ENTRIES) return;
    const dropCount = Math.floor(MAX_CACHE_ENTRIES * 0.2);
    let i = 0;
    for (const key of map.keys()) {
      map.delete(key);
      i++;
      if (i >= dropCount) break;
    }
  }

  function recordMapping(remoteIp, domain, clientIp = '') {
    const cleanIp = normalizeIp(remoteIp);
    const cleanDomain = String(domain || '').trim().replace(/\.$/, '').toLowerCase();
    if (!cleanIp || !cleanDomain) return;

    const now = Date.now();
    globalIpToDomain.set(cleanIp, { domain: cleanDomain, updatedAt: now });
    pruneMapIfLarge(globalIpToDomain);

    if (clientIp) {
      const cleanClient = normalizeIp(clientIp);
      if (cleanClient) {
        clientIpToDomain.set(`${cleanClient}|${cleanIp}`, {
          domain: cleanDomain,
          updatedAt: now,
        });
        pruneMapIfLarge(clientIpToDomain);
      }
    }
  }

  function seedCacheEntry(remoteIp, domain, clientIp = '') {
    recordMapping(remoteIp, domain, clientIp);
  }

  function resolveIpToDomain(remoteIp, clientIp = '') {
    const cleanIp = normalizeIp(remoteIp);
    if (!cleanIp) return '';

    if (clientIp) {
      const cleanClient = normalizeIp(clientIp);
      const specific = clientIpToDomain.get(`${cleanClient}|${cleanIp}`);
      if (specific) return specific.domain;
    }

    const global = globalIpToDomain.get(cleanIp);
    return global ? global.domain : '';
  }

  function forwardQuery(rawMsg, targetDns) {
    return new Promise((resolve, reject) => {
      const client = dgram.createSocket('udp4');
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          client.close();
        } catch {}
        reject(new Error(`Upstream DNS timeout (${targetDns})`));
      }, UPSTREAM_TIMEOUT_MS);

      client.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          client.close();
        } catch {}
        reject(err);
      });

      client.once('message', (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          client.close();
        } catch {}
        resolve(response);
      });

      client.send(rawMsg, 0, rawMsg.length, 53, targetDns, (err) => {
        if (err && !settled) {
          settled = true;
          clearTimeout(timer);
          try {
            client.close();
          } catch {}
          reject(err);
        }
      });
    });
  }

  function persistDnsEvent({ clientIp, domain, queryType, resolvedIps }) {
    const now = Date.now();
    const dedupKey = `${clientIp}|${domain}|${queryType}`;
    const prevTs = recentQueries.get(dedupKey);
    if (prevTs && now - prevTs < DEDUP_WINDOW_MS) {
      return;
    }
    recentQueries.set(dedupKey, now);
    if (recentQueries.size > 5000) {
      for (const [k, ts] of recentQueries.entries()) {
        if (now - ts >= DEDUP_WINDOW_MS * 2) recentQueries.delete(k);
      }
    }

    const machine = repos.getMachineByIp(clientIp);
    const log = repos.insertDnsLog({
      machine_id: machine ? machine.id : null,
      client_ip: clientIp,
      domain,
      resolved_ips: resolvedIps,
      query_type: queryType,
      timestamp: now,
    });

    if (typeof onQuery === 'function') {
      onQuery(log, machine);
    }
  }

  async function handleMessage(msg, rinfo) {
    queryCount++;
    const clientIp = normalizeIp(rinfo.address);
    let question = null;

    try {
      const decoded = dnsPacket.decode(msg);
      if (decoded.questions && decoded.questions.length > 0) {
        question = decoded.questions[0];
      }
    } catch {
      // Malformed packet; ignore gracefully
      return;
    }

    const domain = question ? String(question.name || '').replace(/\.$/, '').toLowerCase() : '';
    const queryType = question ? String(question.type || 'A') : 'A';

    let responseBuf = null;
    try {
      responseBuf = await forwardQuery(msg, upstreamDns);
    } catch {
      if (fallbackDns && fallbackDns !== upstreamDns) {
        try {
          responseBuf = await forwardQuery(msg, fallbackDns);
        } catch {
          responseBuf = null;
        }
      }
    }

    const resolvedIps = [];
    if (responseBuf && socket && running) {
      socket.send(responseBuf, 0, responseBuf.length, rinfo.port, rinfo.address, () => {});
      try {
        const answerPacket = dnsPacket.decode(responseBuf);
        if (Array.isArray(answerPacket.answers)) {
          for (const ans of answerPacket.answers) {
            if ((ans.type === 'A' || ans.type === 'AAAA') && ans.data) {
              const ansIp = normalizeIp(ans.data);
              resolvedIps.push(ansIp);
              if (domain) {
                recordMapping(ansIp, domain, clientIp);
              }
              if (ans.name) {
                recordMapping(ansIp, ans.name, clientIp);
              }
            }
          }
        }
      } catch {
        // Ignore decode errors on answer
      }
    }

    if (domain) {
      try {
        persistDnsEvent({ clientIp, domain, queryType, resolvedIps });
      } catch {
        // Never crash DNS listener on DB error
      }
    }
  }

  async function stop() {
    running = false;
    if (!socket) return;
    const oldSocket = socket;
    socket = null;
    await new Promise((resolve) => {
      try {
        oldSocket.removeAllListeners();
        oldSocket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  async function start(options = {}) {
    await stop();

    bindIp = options.bindIp ? normalizeIp(options.bindIp) : '0.0.0.0';
    port = Number(options.port) || 53;
    upstreamDns = String(options.upstreamDns || '8.8.8.8').trim();
    fallbackDns = String(options.fallbackDns || '1.1.1.1').trim();
    lastError = null;

    return new Promise((resolve) => {
      const server = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      const onBindError = (err) => {
        running = false;
        lastError = err.message || String(err);
        try {
          server.close();
        } catch {}
        socket = null;
        resolve(getStatus());
      };

      server.once('error', onBindError);
      server.on('message', handleMessage);

      server.bind(port, bindIp, () => {
        server.removeListener('error', onBindError);
        server.on('error', (err) => {
          lastError = err.message || String(err);
        });
        socket = server;
        running = true;
        resolve(getStatus());
      });
    });
  }

  function getStatus() {
    return {
      running,
      bindIp,
      port,
      upstreamDns,
      fallbackDns,
      error: lastError,
      cacheSize: globalIpToDomain.size,
      queryCount,
    };
  }

  function getCacheSnapshot(limit = 200) {
    const entries = [];
    for (const [ip, info] of globalIpToDomain.entries()) {
      entries.push({ ip, domain: info.domain, updatedAt: info.updatedAt });
    }
    entries.sort((a, b) => b.updatedAt - a.updatedAt);
    return entries.slice(0, Math.min(Math.max(Number(limit) || 200, 1), 2000));
  }

  return {
    start,
    stop,
    getStatus,
    resolveIpToDomain,
    getCacheSnapshot,
    seedCacheEntry,
  };
}

module.exports = {
  createDnsServer,
};
