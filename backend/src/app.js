const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { openDatabase } = require('./db');
const { Store } = require('./store');
const { Auth } = require('./auth');
const { AlertEngine } = require('./alerts');
const { Monitor } = require('./monitor');
const { Simulator } = require('./simulator');
const { Computer, COMPUTER_ID } = require('./computer');
const { collect } = require('./snmp');
const { createApi } = require('./api');
const { createLive } = require('./live');
const { prometheus } = require('./prometheus');
const { errorHandler } = require('./errors');
const logger = require('./logger');

/** Adds the demo devices on the first run, with a day of generated history. */
async function seedDemo(store, simulator) {
  const known = new Map((await store.devices()).map((d) => [d.id, d]));
  const missing = simulator.devices().filter((d) => !known.has(d.id));
  if (known.size && missing.length) return; // Someone edited the list. Leave it alone.
  for (const device of missing) await store.saveDevice(device);
  if (missing.length) {
    const rows = simulator.history();
    await store.addSamples(rows, { rolledUp: true });
    logger.info(`Added ${missing.length} simulated devices with ${rows.length} past readings`);
  }
}

/** Adds the computer this runs on, once. If someone deletes it later, it stays away. */
async function addComputer(store, port) {
  const computer = new Computer({ port });
  const [added] = await store.db.query("INSERT INTO settings (key, value) VALUES ('this-computer', 'added') ON CONFLICT (key) DO NOTHING RETURNING key");
  if (!added && !(await store.device(COMPUTER_ID))) return null;
  await computer.start();
  if (added) await store.saveDevice(computer.device());
  return computer;
}

async function createServer(config, { poll = collect } = {}) {
  const db = await openDatabase(config);
  const store = new Store(db);
  const auth = new Auth(db, config);
  await auth.initialize();

  const simulator = config.demoMode ? new Simulator({ basePort: config.simulatorPort }) : null;
  if (simulator) {
    await simulator.start();
    await seedDemo(store, simulator);
  }

  const computer = config.monitorThisComputer ? await addComputer(store, config.simulatorPort - 1) : null;
  const pollFresh = async (device, options) => {
    if (computer && device.id === COMPUTER_ID) await computer.refresh();
    return poll(device, options);
  };

  let live = { broadcast() {}, close() {} };
  const alerts = new AlertEngine(db, { webhookUrl: config.alertWebhookUrl, onChange: () => live.broadcast({ type: 'alerts' }) });
  await alerts.initialize();
  if (simulator) alerts.learn(simulator.history().slice(-60 * 12 * 8));
  const monitor = new Monitor({ store, alerts, config, poll: pollFresh, onRound: () => live.broadcast({ type: 'round' }) });

  const app = express();
  // Render and similar hosts put one proxy in front; this makes rate limits see the visitor's address.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { 'connect-src': ["'self'", 'ws:', 'wss:'], 'upgrade-insecure-requests': null } },
  }));
  if (config.allowedOrigins.length) app.use(cors({ origin: config.allowedOrigins }));
  app.use(compression());

  app.get('/health', async (req, res) => {
    const ok = await db.query('SELECT 1').then(() => true, () => false);
    res.status(ok ? 200 : 503).json({ status: ok ? 'healthy' : 'database unavailable', uptime: Math.round(process.uptime()), lastPoll: monitor.lastRound });
  });
  app.get('/metrics', prometheus({ store, monitor, token: config.prometheusToken }));
  app.use('/api', rateLimit({ windowMs: 60000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Wait a minute.' } }));
  app.use('/api', express.json({ limit: '50kb' }));
  app.use('/api', createApi({ store, alerts, monitor, auth, simulator, computer, config, databaseKind: db.kind, broadcast: (message) => live.broadcast(message) }));

  if (fs.existsSync(path.join(config.frontendDir, 'index.html'))) {
    app.use('/assets', express.static(path.join(config.frontendDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(config.frontendDir, { index: false }));
    // Pages are routed in the browser, so every other address gets the same file.
    app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(config.frontendDir, 'index.html')));
  }
  app.use(errorHandler);

  const server = http.createServer(app);
  live = createLive(server, auth);

  return {
    server, store, alerts, monitor, simulator, auth,
    async close() {
      await monitor.stop();
      live.close();
      simulator?.stop();
      computer?.stop();
      server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => { server.close(resolve); });
      await db.close();
    },
  };
}

module.exports = { createServer };
