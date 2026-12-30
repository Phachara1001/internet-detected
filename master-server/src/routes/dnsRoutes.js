'use strict';

const express = require('express');

function createDnsRoutes({ repos, dnsServer }) {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json(dnsServer.getStatus());
  });

  router.get('/logs', (req, res) => {
    const logs = repos.getDnsLogs({
      machineId: req.query.machineId,
      limit: req.query.limit,
      search: req.query.search,
    });
    res.json({ logs });
  });

  router.get('/cache', (req, res) => {
    const entries = dnsServer.getCacheSnapshot(req.query.limit);
    res.json({ entries });
  });

  return router;
}

module.exports = {
  createDnsRoutes,
};
