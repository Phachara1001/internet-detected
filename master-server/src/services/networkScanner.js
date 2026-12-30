'use strict';

const os = require('os');
const { execFile } = require('child_process');
const { normalizeIp } = require('../config');

function ipv4ToInt(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIpv4(num) {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

function netmaskToPrefix(netmask) {
  const maskInt = ipv4ToInt(netmask);
  if (maskInt === null) return 24;
  let count = 0;
  let val = maskInt;
  for (let i = 0; i < 32; i++) {
    if ((val & 0x80000000) !== 0) count++;
    val = (val << 1) >>> 0;
  }
  return count;
}

function computeSubnetCidr(ip, netmask) {
  const ipInt = ipv4ToInt(ip);
  const maskInt = ipv4ToInt(netmask);
  if (ipInt === null || maskInt === null) return '';
  const networkInt = (ipInt & maskInt) >>> 0;
  const prefix = netmaskToPrefix(netmask);
  return `${intToIpv4(networkInt)}/${prefix}`;
}

function isIpInSubnet(ip, subnetIp, netmask) {
  const target = ipv4ToInt(normalizeIp(ip));
  const base = ipv4ToInt(normalizeIp(subnetIp));
  const mask = ipv4ToInt(netmask);
  if (target === null || base === null || mask === null) return false;
  return ((target & mask) >>> 0) === ((base & mask) >>> 0);
}

function getWindowsGateways() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(new Map());
      return;
    }

    execFile('route', ['print', '-4'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      const map = new Map();
      if (err || !stdout) {
        resolve(map);
        return;
      }

      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('0.0.0.0')) continue;
        const parts = trimmed.split(/\s+/);
        // Format: NetworkDestination Netmask Gateway Interface Metric
        if (parts.length >= 5 && parts[0] === '0.0.0.0' && parts[1] === '0.0.0.0') {
          const gateway = parts[2];
          const ifaceIp = parts[3];
          const metric = Number(parts[4]) || 9999;
          const prev = map.get(ifaceIp);
          if (!prev || metric < prev.metric) {
            map.set(ifaceIp, { gateway, metric });
          }
        }
      }

      const result = new Map();
      for (const [ifaceIp, info] of map.entries()) {
        result.set(ifaceIp, info.gateway);
      }
      resolve(result);
    });
  });
}

async function scanNetworkInterfaces() {
  const raw = os.networkInterfaces();
  const gateways = await getWindowsGateways();
  const results = [];

  for (const [name, addrs] of Object.entries(raw)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      const isV4 = addr.family === 'IPv4' || addr.family === 4;
      if (!isV4 || addr.internal) continue;

      const ip = normalizeIp(addr.address);
      const netmask = addr.netmask || '255.255.255.0';
      const subnet = computeSubnetCidr(ip, netmask);
      const gateway = gateways.get(ip) || '';
      const mac = String(addr.mac || '').toUpperCase();

      results.push({
        name,
        ip,
        netmask,
        subnet,
        cidr: addr.cidr || subnet,
        gateway,
        mac,
      });
    }
  }

  return results;
}

module.exports = {
  scanNetworkInterfaces,
  computeSubnetCidr,
  isIpInSubnet,
  ipv4ToInt,
  netmaskToPrefix,
};
