'use strict';

const express = require('express');

function createMachineRoutes({ repos, screenshotStore, socketHub, agentGateway }) {
  const router = express.Router();

  function parseId(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid machine id' });
      return null;
    }
    return id;
  }

  function ensureMachine(req, res) {
    const id = parseId(req, res);
    if (id === null) return null;
    const machine = repos.getMachineById(id);
    if (!machine) {
      res.status(404).json({ error: 'Machine not found' });
      return null;
    }
    return machine;
  }

  router.get('/', (req, res) => {
    const role = req.query.role ? String(req.query.role).toUpperCase() : 'ALL';
    const includeIgnored = String(req.query.includeIgnored || 'false').toLowerCase() === 'true';
    const machines = repos.listMachines({ role, includeIgnored });
    res.json({ machines });
  });

  router.get('/:id', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    res.json({
      machine,
      hasScreenshot: screenshotStore.has(machine.id),
    });
  });

  router.get('/:id/screenshot', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const frame = screenshotStore.get(machine.id);
    if (!frame) {
      res.status(404).json({ error: 'No screenshot available for this machine' });
      return;
    }
    if (String(req.query.format || '').toLowerCase() === 'json') {
      res.json({
        machineId: machine.id,
        width: frame.width,
        height: frame.height,
        activeWindow: frame.activeWindow,
        updatedAt: frame.updatedAt,
        base64: frame.base64,
      });
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.send(frame.buffer);
  });

  router.patch('/:id', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const { custom_name } = req.body || {};
    if (custom_name === undefined) {
      res.status(400).json({ error: 'custom_name is required' });
      return;
    }
    const updated = repos.updateMachineName(machine.id, custom_name);
    socketHub.broadcastMachineUpdate(updated);
    socketHub.broadcastListsUpdate();
    res.json({ machine: updated });
  });

  router.post('/:id/approve', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const customName = req.body?.custom_name;
    const updated = repos.setMachineRole(machine.id, 'REGISTERED', customName);
    const log = repos.insertConnectionLog({
      machine_id: updated.id,
      event_type: 'CONNECT',
      detail: 'Approved by administrator (added to REGISTERED roster)',
      timestamp: Date.now(),
    });
    agentGateway.sendToMachine(updated.id, {
      type: 'role_changed',
      timestamp: Date.now(),
      data: { role: 'REGISTERED', custom_name: updated.custom_name },
    });
    socketHub.emitToInspector(updated.id, 'connection:new', log);
    socketHub.broadcastMachineUpdate(updated);
    socketHub.broadcastListsUpdate();
    res.json({ machine: updated });
  });

  router.post('/:id/ignore', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const updated = repos.setMachineIgnored(machine.id, true);
    socketHub.broadcastListsUpdate();
    res.json({ machine: updated });
  });

  router.post('/:id/block', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const updated = repos.setMachineRole(machine.id, 'BLOCKED');
    agentGateway.disconnectMachine(updated.id, 4003, 'Blocked by administrator');
    socketHub.broadcastMachineUpdate(updated);
    socketHub.broadcastListsUpdate();
    res.json({ machine: updated });
  });

  router.post('/:id/acknowledge', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const updated = repos.acknowledgeMachine(machine.id);
    socketHub.broadcastMachineUpdate(updated);
    res.json({ machine: updated });
  });

  router.delete('/:id', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    agentGateway.disconnectMachine(machine.id, 4004, 'Removed by administrator');
    screenshotStore.delete(machine.id);
    repos.deleteMachine(machine.id);
    socketHub.broadcastListsUpdate();
    res.json({ ok: true, id: machine.id });
  });

  // --- Inspector Logs ---
  router.get('/:id/connection-logs', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const logs = repos.getConnectionLogs(machine.id, {
      limit: req.query.limit,
      eventType: req.query.eventType,
    });
    res.json({ logs });
  });

  router.get('/:id/traffic-logs', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const logs = repos.getTrafficLogs(machine.id, {
      limit: req.query.limit,
      minBytes: req.query.minBytes,
      search: req.query.search,
    });
    res.json({ logs });
  });

  router.get('/:id/git-logs', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const type = String(req.query.type || 'all').toLowerCase();
    const logs = repos.getGitLogs(machine.id, {
      limit: req.query.limit,
      type,
    });
    res.json({ logs });
  });

  router.get('/:id/dns-logs', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const logs = repos.getDnsLogs({
      machineId: machine.id,
      limit: req.query.limit,
      search: req.query.search,
    });
    res.json({ logs });
  });

  router.get('/:id/window-logs', (req, res) => {
    const machine = ensureMachine(req, res);
    if (!machine) return;
    const logs = repos.getWindowLogs(machine.id, {
      limit: req.query.limit,
    });
    res.json({ logs });
  });

  return router;
}

module.exports = {
  createMachineRoutes,
};
