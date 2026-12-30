'use strict';

function createWatchdog({ repos, socketHub, config }) {
  let timer = null;

  function tick() {
    const now = Date.now();
    const dropMs = config.dropThresholdMs;
    const disconnectMs = config.disconnectThresholdMs;

    const registered = repos.listMachines({ role: 'REGISTERED' });
    for (const machine of registered) {
      const elapsed = now - Number(machine.last_seen || 0);

      if (elapsed >= disconnectMs && machine.status !== 'DISCONNECTED') {
        const droppedSince = machine.dropped_since || Number(machine.last_seen || now);
        const updated = repos.markDisconnected(
          machine.id,
          'HEARTBEAT_TIMEOUT',
          droppedSince,
          true
        );
        const log = repos.insertConnectionLog({
          machine_id: machine.id,
          event_type: 'DISCONNECT',
          detail: `No heartbeat for ${Math.round(elapsed / 1000)}s (threshold ${Math.round(disconnectMs / 1000)}s)`,
          timestamp: now,
        });
        socketHub.emitToInspector(machine.id, 'connection:new', log);
        socketHub.broadcastMachineUpdate(updated);
        socketHub.broadcastMachineEvent('machine:disconnected', {
          machine: updated,
          reason: 'HEARTBEAT_TIMEOUT',
          elapsedMs: elapsed,
          timestamp: now,
        });
        socketHub.broadcastCriticalAlert({
          level: 'CRITICAL',
          eventType: 'DISCONNECT',
          machineId: updated.id,
          machineName: updated.custom_name || updated.hostname,
          ip: updated.ip_address,
          detail: `Heartbeat timeout (${Math.round(elapsed / 1000)}s)`,
          timestamp: now,
        });
      } else if (
        elapsed >= dropMs &&
        elapsed < disconnectMs &&
        machine.status === 'ONLINE'
      ) {
        const updated = repos.markDropped(machine.id, Number(machine.last_seen || now));
        const log = repos.insertConnectionLog({
          machine_id: machine.id,
          event_type: 'DROP',
          detail: `Heartbeat delayed (${Math.round(elapsed / 1000)}s)`,
          timestamp: now,
        });
        socketHub.emitToInspector(machine.id, 'connection:new', log);
        socketHub.broadcastMachineEvent('machine:dropped', {
          machine: updated,
          elapsedMs: elapsed,
          timestamp: now,
        });
        socketHub.broadcastMachineUpdate(updated);
      }
    }

    // Mark stale unregistered machines offline without triggering critical alarm.
    const unregistered = repos.listMachines({ role: 'UNREGISTERED', includeIgnored: true });
    for (const machine of unregistered) {
      const elapsed = now - Number(machine.last_seen || 0);
      if (elapsed >= disconnectMs && machine.status !== 'DISCONNECTED') {
        const updated = repos.markDisconnected(
          machine.id,
          'HEARTBEAT_TIMEOUT',
          Number(machine.last_seen || now),
          false
        );
        socketHub.broadcastUnregisteredUpdate(updated);
      }
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(tick, config.watchdogIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return {
    start,
    stop,
    tick,
  };
}

module.exports = {
  createWatchdog,
};
