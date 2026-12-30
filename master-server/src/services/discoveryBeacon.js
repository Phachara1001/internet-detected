'use strict';

const dgram = require('dgram');

function createDiscoveryBeacon({ repos, config, getHttpPort }) {
  let socket = null;
  let running = false;
  let lastError = null;

  async function stop() {
    running = false;
    if (!socket) return;
    const old = socket;
    socket = null;
    await new Promise((resolve) => {
      try {
        old.removeAllListeners();
        old.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  async function start() {
    await stop();
    if (!config.enableDiscoveryBeacon) {
      return getStatus();
    }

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
      server.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim();
        if (text !== 'CONTEST_MASTER_DISCOVER') return;

        const selectedNet = repos.getSelectedNetwork();
        const payload = JSON.stringify({
          type: 'CONTEST_MASTER_INFO',
          ip: selectedNet ? selectedNet.ip : '',
          httpPort: typeof getHttpPort === 'function' ? getHttpPort() : config.port,
          wsPath: '/ws/agent',
          dnsPort: Number(repos.getSetting('dns_port', config.dnsPort)) || config.dnsPort,
          contestName: repos.getSetting('contest_name', 'LAN Coding Contest'),
        });

        const buf = Buffer.from(payload, 'utf8');
        server.send(buf, 0, buf.length, rinfo.port, rinfo.address, () => {});
      });

      server.bind(config.discoveryPort, '0.0.0.0', () => {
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
      port: config.discoveryPort,
      error: lastError,
    };
  }

  return {
    start,
    stop,
    getStatus,
  };
}

module.exports = {
  createDiscoveryBeacon,
};
