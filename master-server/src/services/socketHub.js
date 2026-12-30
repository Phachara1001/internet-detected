'use strict';

const { Server: SocketIOServer } = require('socket.io');

function createSocketHub({ httpServer, repos, dnsServer, onLiveViewChange }) {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
  });

  // machineId -> Set<socketId>
  const liveViewers = new Map();

  function getSetupState() {
    return {
      setupCompleted: repos.getSetting('setup_completed', '0') === '1',
      rosterLocked: repos.isRosterLocked(),
      contestName: repos.getSetting('contest_name', 'LAN Coding Contest'),
      selectedNetwork: repos.getSelectedNetwork(),
      dnsPort: Number(repos.getSetting('dns_port', '53')) || 53,
      upstreamDns: repos.getSetting('upstream_dns', '8.8.8.8'),
    };
  }

  function buildInitialState() {
    return {
      setup: getSetupState(),
      machines: repos.listMachines({ role: 'REGISTERED' }),
      unregistered: repos.listMachines({ role: 'UNREGISTERED', includeIgnored: false }),
      blocked: repos.listMachines({ role: 'BLOCKED' }),
      dnsStatus: dnsServer.getStatus(),
    };
  }

  function addLiveViewer(machineId, socketId) {
    const id = Number(machineId);
    if (!Number.isInteger(id) || id <= 0) return;
    let viewers = liveViewers.get(id);
    if (!viewers) {
      viewers = new Set();
      liveViewers.set(id, viewers);
    }
    const prevSize = viewers.size;
    viewers.add(socketId);
    if (prevSize === 0 && viewers.size === 1 && typeof onLiveViewChange === 'function') {
      onLiveViewChange(id, true, 2);
    }
  }

  function removeLiveViewer(machineId, socketId) {
    const id = Number(machineId);
    const viewers = liveViewers.get(id);
    if (!viewers || !viewers.has(socketId)) return;
    viewers.delete(socketId);
    if (viewers.size === 0) {
      liveViewers.delete(id);
      if (typeof onLiveViewChange === 'function') {
        onLiveViewChange(id, false, 0);
      }
    }
  }

  function removeSocketFromAllLiveViews(socketId) {
    for (const [id, viewers] of Array.from(liveViewers.entries())) {
      if (viewers.has(socketId)) {
        removeLiveViewer(id, socketId);
      }
    }
  }

  io.on('connection', (socket) => {
    socket.emit('state:init', buildInitialState());

    socket.on('liveview:start', (payload) => {
      const machineId = typeof payload === 'object' ? payload?.machineId : payload;
      const id = Number(machineId);
      if (!Number.isInteger(id) || id <= 0) return;
      socket.join(`live:${id}`);
      addLiveViewer(id, socket.id);
    });

    socket.on('liveview:stop', (payload) => {
      const machineId = typeof payload === 'object' ? payload?.machineId : payload;
      const id = Number(machineId);
      if (!Number.isInteger(id) || id <= 0) return;
      socket.leave(`live:${id}`);
      removeLiveViewer(id, socket.id);
    });

    socket.on('inspector:join', (payload) => {
      const machineId = typeof payload === 'object' ? payload?.machineId : payload;
      const id = Number(machineId);
      if (!Number.isInteger(id) || id <= 0) return;
      socket.join(`machine:${id}`);
    });

    socket.on('inspector:leave', (payload) => {
      const machineId = typeof payload === 'object' ? payload?.machineId : payload;
      const id = Number(machineId);
      if (!Number.isInteger(id) || id <= 0) return;
      socket.leave(`machine:${id}`);
    });

    socket.on('disconnect', () => {
      removeSocketFromAllLiveViews(socket.id);
    });
  });

  function broadcastMachineUpdate(machine) {
    if (!machine) return;
    io.emit('machine:update', machine);
  }

  function broadcastListsUpdate() {
    io.emit('machines:lists', {
      machines: repos.listMachines({ role: 'REGISTERED' }),
      unregistered: repos.listMachines({ role: 'UNREGISTERED', includeIgnored: false }),
      blocked: repos.listMachines({ role: 'BLOCKED' }),
    });
  }

  function broadcastUnregisteredUpdate(machine) {
    if (machine) {
      io.emit('unregistered:update', machine);
    }
    broadcastListsUpdate();
  }

  function broadcastSetupUpdate(eventName = 'setup:updated') {
    io.emit(eventName, {
      setup: getSetupState(),
      dnsStatus: dnsServer.getStatus(),
    });
  }

  function broadcastCriticalAlert(alert) {
    io.emit('alert:critical', {
      timestamp: Date.now(),
      ...alert,
    });
  }

  function broadcastMachineEvent(eventName, payload) {
    io.emit(eventName, payload);
  }

  function emitToInspector(machineId, eventName, data) {
    io.to(`machine:${Number(machineId)}`).emit(eventName, data);
  }

  function emitScreenshot(machineId, payload, sendThumb = false) {
    const id = Number(machineId);
    io.to(`live:${id}`).emit('screenshot:frame', payload);
    if (sendThumb) {
      io.emit('screenshot:thumb', {
        machineId: id,
        updatedAt: payload.updatedAt,
        width: payload.width,
        height: payload.height,
        activeWindow: payload.activeWindow,
        url: `/api/machines/${id}/screenshot?t=${payload.updatedAt}`,
      });
    }
  }

  function hasLiveViewers(machineId) {
    const viewers = liveViewers.get(Number(machineId));
    return Boolean(viewers && viewers.size > 0);
  }

  function close() {
    return new Promise((resolve) => {
      io.close(() => resolve());
    });
  }

  return {
    io,
    getSetupState,
    broadcastMachineUpdate,
    broadcastListsUpdate,
    broadcastUnregisteredUpdate,
    broadcastSetupUpdate,
    broadcastCriticalAlert,
    broadcastMachineEvent,
    emitToInspector,
    emitScreenshot,
    hasLiveViewers,
    close,
  };
}

module.exports = {
  createSocketHub,
};
