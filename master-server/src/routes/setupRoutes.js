'use strict';

const express = require('express');
const { scanNetworkInterfaces } = require('../services/networkScanner');

function createSetupRoutes({ repos, dnsServer, socketHub, config }) {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json({
      setup: socketHub.getSetupState(),
      dnsStatus: dnsServer.getStatus(),
      counts: {
        registered: repos.listMachines({ role: 'REGISTERED' }).length,
        unregistered: repos.listMachines({ role: 'UNREGISTERED', includeIgnored: false }).length,
        blocked: repos.listMachines({ role: 'BLOCKED' }).length,
      },
    });
  });

  router.get('/interfaces', async (_req, res) => {
    try {
      const interfaces = await scanNetworkInterfaces();
      res.json({ interfaces });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to scan network interfaces' });
    }
  });

  router.post('/network', async (req, res) => {
    try {
      const {
        name,
        ip,
        netmask,
        subnet,
        gateway = '',
        mac = '',
        dnsPort,
        upstreamDns,
        contestName,
      } = req.body || {};

      if (!ip || !netmask) {
        res.status(400).json({ error: 'ip and netmask are required' });
        return;
      }

      const selectedNetwork = {
        name: String(name || 'Selected Adapter'),
        ip: String(ip).trim(),
        netmask: String(netmask).trim(),
        subnet: String(subnet || '').trim(),
        gateway: String(gateway || '').trim(),
        mac: String(mac || '').trim(),
      };

      const targetDnsPort = Number(dnsPort) || Number(repos.getSetting('dns_port', config.dnsPort)) || config.dnsPort;
      const targetUpstream = String(
        upstreamDns || repos.getSetting('upstream_dns', config.upstreamDns) || config.upstreamDns
      ).trim();

      repos.setSetting('selected_network', JSON.stringify(selectedNetwork));
      repos.setSetting('dns_port', String(targetDnsPort));
      repos.setSetting('upstream_dns', targetUpstream);
      if (contestName && String(contestName).trim()) {
        repos.setSetting('contest_name', String(contestName).trim());
      }

      const dnsStatus = await dnsServer.start({
        bindIp: selectedNetwork.ip,
        port: targetDnsPort,
        upstreamDns: targetUpstream,
        fallbackDns: config.fallbackDns,
      });

      socketHub.broadcastSetupUpdate('setup:updated');

      res.json({
        ok: true,
        selectedNetwork,
        dnsStatus,
      });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to configure competition network' });
    }
  });

  router.post('/lock', (req, res) => {
    try {
      const { machineIds, customNames, contestName } = req.body || {};
      if (contestName && String(contestName).trim()) {
        repos.setSetting('contest_name', String(contestName).trim());
      }

      const lists = repos.lockRoster({ machineIds, customNames });
      socketHub.broadcastSetupUpdate('setup:locked');
      socketHub.broadcastListsUpdate();

      res.json({
        ok: true,
        setup: socketHub.getSetupState(),
        ...lists,
      });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to lock roster' });
    }
  });

  router.post('/unlock', (_req, res) => {
    repos.setSetting('roster_locked', '0');
    socketHub.broadcastSetupUpdate('setup:updated');
    res.json({
      ok: true,
      setup: socketHub.getSetupState(),
    });
  });

  return router;
}

module.exports = {
  createSetupRoutes,
};
