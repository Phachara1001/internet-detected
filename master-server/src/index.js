'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const express = require('express');
const cors = require('cors');

const { getConfig } = require('./config');
const { initDatabase } = require('./db/database');
const { createRepositories } = require('./db/repositories');
const { createDnsServer } = require('./services/dnsServer');
const { createDiscoveryBeacon } = require('./services/discoveryBeacon');
const { createScreenshotStore } = require('./services/screenshotStore');
const { createSocketHub } = require('./services/socketHub');
const { createAgentGateway } = require('./services/agentGateway');
const { createWatchdog } = require('./services/watchdog');
const { createSetupRoutes } = require('./routes/setupRoutes');
const { createMachineRoutes } = require('./routes/machineRoutes');
const { createDnsRoutes } = require('./routes/dnsRoutes');

function createMasterServer(overrides = {}) {
  const config = getConfig(overrides);
  const db = initDatabase(config.dbPath, {
    upstreamDns: config.upstreamDns,
    dnsPort: config.dnsPort,
  });
  const repos = createRepositories(db);
  const screenshotStore = createScreenshotStore();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  const httpServer = http.createServer(app);

  // Forward-declared so socketHub and dnsServer can reference them safely
  let agentGateway = null;
  let socketHub = null;

  const dnsServer = createDnsServer({
    repos,
    onQuery: (log, machine) => {
      if (!socketHub) return;
      socketHub.io.emit('dns:query', {
        ...log,
        machine_name: machine ? machine.custom_name || machine.hostname : '',
      });
      if (machine) {
        socketHub.emitToInspector(machine.id, 'dns:new', log);
      }
    },
  });

  socketHub = createSocketHub({
    httpServer,
    repos,
    dnsServer,
    onLiveViewChange: (machineId, enabled, fps) => {
      if (agentGateway) {
        agentGateway.setLiveView(machineId, enabled, fps);
      }
    },
  });

  agentGateway = createAgentGateway({
    httpServer,
    repos,
    dnsServer,
    screenshotStore,
    socketHub,
    config,
  });

  const watchdog = createWatchdog({
    repos,
    socketHub,
    config,
  });

  const discoveryBeacon = createDiscoveryBeacon({
    repos,
    config,
    getHttpPort: () => {
      const addr = httpServer.address();
      return addr && typeof addr === 'object' ? addr.port : config.port;
    },
  });

  // --- Health ---
  app.get('/api/health', (_req, res) => {
    const addr = httpServer.address();
    res.json({
      ok: true,
      service: 'contest-master-server',
      phase: 1,
      port: addr && typeof addr === 'object' ? addr.port : config.port,
      uptimeSec: Math.round(process.uptime()),
      connectedAgents: agentGateway.getConnectedCount(),
      dnsStatus: dnsServer.getStatus(),
      discoveryBeacon: discoveryBeacon.getStatus(),
      setup: socketHub.getSetupState(),
    });
  });

  // --- API Routes ---
  app.use('/api/setup', createSetupRoutes({ repos, dnsServer, socketHub, config }));
  app.use(
    '/api/machines',
    createMachineRoutes({ repos, screenshotStore, socketHub, agentGateway })
  );
  app.use('/api/dns', createDnsRoutes({ repos, dnsServer }));

  // --- Static UI (Phase 2 master-ui/dist) ---
  const indexHtmlPath = path.join(config.staticUiDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(config.staticUiDir));
    app.get(/^(?!\/api\/|\/ws\/|\/socket\.io\/).*/, (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'LAN Coding Contest Monitor - Master Server',
        status: 'running',
        note: 'Web UI (master-ui/dist) will be served here once Phase 2 is built.',
        endpoints: {
          health: '/api/health',
          setupInterfaces: '/api/setup/interfaces',
          machines: '/api/machines',
          dnsStatus: '/api/dns/status',
          agentWebSocket: '/ws/agent',
          socketIo: '/socket.io/',
        },
      });
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({
      error: err.message || 'Internal server error',
    });
  });

  async function start() {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(config.port, config.host, () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });

    watchdog.start();
    await discoveryBeacon.start();

    if (config.autoStartDns) {
      const savedNet = repos.getSelectedNetwork();
      if (savedNet && savedNet.ip) {
        const savedDnsPort = Number(repos.getSetting('dns_port', config.dnsPort)) || config.dnsPort;
        const savedUpstream = repos.getSetting('upstream_dns', config.upstreamDns);
        await dnsServer.start({
          bindIp: savedNet.ip,
          port: savedDnsPort,
          upstreamDns: savedUpstream,
          fallbackDns: config.fallbackDns,
        });
      }
    }

    const addr = httpServer.address();
    return {
      host: config.host,
      port: addr && typeof addr === 'object' ? addr.port : config.port,
      dnsStatus: dnsServer.getStatus(),
      discoveryBeacon: discoveryBeacon.getStatus(),
    };
  }

  async function stop() {
    watchdog.stop();
    await discoveryBeacon.stop();
    await dnsServer.stop();
    await agentGateway.close();
    await socketHub.close();
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
    try {
      db.close();
    } catch {}
  }

  return {
    app,
    httpServer,
    db,
    repos,
    config,
    dnsServer,
    discoveryBeacon,
    screenshotStore,
    socketHub,
    agentGateway,
    watchdog,
    start,
    stop,
  };
}

function parseCliArgs(argv) {
  const opts = {
    openBrowser: process.env.OPEN_BROWSER !== 'false',
    appMode: false,
    overrides: {},
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-browser') {
      opts.openBrowser = false;
    } else if (arg === '--app') {
      opts.appMode = true;
    } else if (arg === '--port' && argv[i + 1]) {
      opts.overrides.port = Number(argv[++i]);
    } else if (arg === '--host' && argv[i + 1]) {
      opts.overrides.host = argv[++i];
    } else if (arg === '--dns-port' && argv[i + 1]) {
      opts.overrides.dnsPort = Number(argv[++i]);
    } else if (arg === '--db-path' && argv[i + 1]) {
      opts.overrides.dbPath = argv[++i];
    }
  }
  return opts;
}

function openDashboard(url, appMode = false) {
  if (process.platform !== 'win32') return;
  try {
    if (appMode) {
      const child = spawn('msedge', [`--app=${url}`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => {
        const fallback = spawn('cmd', ['/c', 'start', '', url], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        fallback.unref();
      });
      child.unref();
      return;
    }

    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    // Non-fatal if browser cannot be opened automatically
  }
}

if (require.main === module) {
  const cli = parseCliArgs(process.argv.slice(2));
  const master = createMasterServer(cli.overrides);
  master
    .start()
    .then((info) => {
      const url = `http://localhost:${info.port}`;
      console.log('===============================================');
      console.log(' LAN Coding Contest Monitor - Master Server');
      console.log('===============================================');
      console.log(` HTTP & UI  : ${url}`);
      console.log(` Agent WS   : ws://<MASTER_IP>:${info.port}/ws/agent`);
      console.log(
        ` Local DNS  : ${
          info.dnsStatus.running
            ? `RUNNING on ${info.dnsStatus.bindIp}:${info.dnsStatus.port}`
            : `STANDBY (${info.dnsStatus.error || 'awaiting network selection'})`
        }`
      );
      console.log(
        ` Discovery  : ${
          info.discoveryBeacon.running
            ? `UDP :${info.discoveryBeacon.port}`
            : `OFF (${info.discoveryBeacon.error || 'disabled'})`
        }`
      );
      console.log('===============================================');
      console.log(' กด Ctrl+C เพื่อปิดโปรแกรม');

      if (cli.openBrowser) {
        openDashboard(url, cli.appMode);
      }
    })
    .catch((err) => {
      console.error('Failed to start Master Server:', err);
      process.exit(1);
    });

  const shutdown = async () => {
    console.log('\nShutting down Master Server...');
    await master.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  createMasterServer,
};
