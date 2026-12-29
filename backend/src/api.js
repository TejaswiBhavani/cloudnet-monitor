const express = require('express');
const Joi = require('joi');
const { rateLimit } = require('express-rate-limit');
const { HttpError, wrap, check } = require('./errors');
const { atLeast } = require('./auth');
const { forecast } = require('./analytics');
const { METRICS } = require('./metrics');
const { RANGES } = require('./store');
const { FAULTS } = require('./simulator');

const TYPES = ['router', 'switch', 'firewall', 'server', 'access_point', 'printer', 'ups', 'other'];
const text = Joi.string().trim().max(120);
const range = Joi.string().valid(...Object.keys(RANGES)).default('24h');
const username = Joi.string().trim().lowercase().pattern(/^[a-z0-9._-]{2,40}$/).invalid('demo').required().messages({
  'string.pattern.base': 'The username needs 2 to 40 letters, numbers, dots or dashes, without spaces', 'any.invalid': 'That username is reserved',
});
const password = Joi.string().min(10).max(72);
const id = Joi.object({ id: Joi.number().integer().min(1).max(2147483647).required() });

const deviceFields = {
  name: text.required(),
  host: Joi.alternatives(Joi.string().ip({ cidr: 'forbidden' }), Joi.string().hostname()).required().messages({ 'alternatives.match': 'host must be an IP address or host name' }),
  port: Joi.number().integer().min(1).max(65535).default(161),
  type: Joi.string().valid(...TYPES).required(),
  vendor: text.lowercase().default('generic'),
  model: text.allow('').default(''),
  location: text.allow('').default(''),
  community: Joi.string().max(120),
  snmp_version: Joi.string().valid('1', '2c').default('2c'),
  parent_id: text.allow(null, '').empty('').default(null),
  enabled: Joi.boolean().default(true),
};
const newDevice = Joi.object({ id: Joi.string().pattern(/^[a-z0-9][a-z0-9-]{0,59}$/).required().messages({ 'string.pattern.base': 'id can use lowercase letters, numbers and dashes' }), ...deviceFields });
const editedDevice = Joi.object(deviceFields);
const rule = Joi.object({
  name: text.required(),
  metric: Joi.string().valid(...Object.keys(METRICS).filter((m) => m !== 'up')).required(),
  operator: Joi.string().valid('>', '<').required(),
  threshold: Joi.number().required(),
  for_seconds: Joi.number().integer().min(0).max(86400).default(0),
  severity: Joi.string().valid('info', 'warning', 'critical').required(),
  device_type: Joi.string().valid(...TYPES).allow(null, '').empty('').default(null),
  enabled: Joi.boolean().default(true),
});

const csvCell = (value) => {
  let cell = value === null || value === undefined ? '' : String(value);
  // A leading = + - or @ would run as a formula when the file is opened in a spreadsheet.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
};

function createApi({ store, alerts, monitor, auth, simulator, computer, config, databaseKind, broadcast }) {
  const router = express.Router();
  const operator = atLeast('operator');
  const admin = atLeast('admin');

  // The SNMP community string works like a password, so only administrators see it.
  const present = (device, user) => {
    const { community, ...rest } = device;
    return { ...rest, ...(user.role === 'admin' ? { community } : {}), ...monitor.view(device.id), fault: device.simulated ? simulator?.fault(device.id) || null : null };
  };
  const find = async (deviceId) => {
    const device = await store.device(deviceId);
    if (!device) throw new HttpError(404, 'Device not found');
    return device;
  };
  const checkParent = async (deviceId, parentId) => {
    const parents = new Map((await store.devices()).map((d) => [d.id, d.parent_id]));
    if (parentId && !parents.has(parentId)) throw new HttpError(400, 'The upstream device does not exist');
    for (let node = parentId; node; node = parents.get(node)) {
      if (node === deviceId) throw new HttpError(400, 'A device cannot sit behind itself');
    }
  };
  const forecasts = async (devices) => {
    const found = [];
    for (const metric of ['memory', 'utilization']) {
      const series = await store.series({ deviceIds: devices.map((d) => d.id), metric, range: '24h' });
      for (const device of devices) {
        const result = forecast(series.filter((p) => p.deviceId === device.id), METRICS[metric].limit);
        if (result && result.hoursToLimit < 24 * 30) found.push({ deviceId: device.id, deviceName: device.name, metric, ...result });
      }
    }
    return found.sort((a, b) => a.hoursToLimit - b.hoursToLimit);
  };

  const signIn = rateLimit({ windowMs: 15 * 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many attempts. Try again in 15 minutes.' } });
  router.post('/auth/login', signIn, wrap(async (req, res) => {
    const body = check(Joi.object({ username: Joi.string().max(120).required(), password: Joi.string().max(200).required() }), req.body);
    res.json(await auth.login(body.username, body.password));
  }));
  router.post('/auth/demo', signIn, wrap(async (req, res) => res.json(auth.demo())));
  // The sign-in page asks this first, to know what to offer.
  router.get('/status', wrap(async (req, res) => res.json({ demo: config.demoMode, setup: await auth.canSetUp(req) })));
  router.post('/auth/setup', signIn, wrap(async (req, res) => res.status(201).json(await auth.setUp(req, check(Joi.object({ username, password: password.required() }), req.body)))));

  router.use(auth.required());

  router.get('/auth/me', (req, res) => res.json(req.user));
  router.post('/auth/password', signIn, wrap(async (req, res) => {
    if (req.user.demo) throw new HttpError(403, 'The demo account has no password');
    const body = check(Joi.object({ current: Joi.string().required(), next: password.required().label('new password') }), req.body);
    await auth.changePassword(req.user, body.current, body.next);
    res.status(204).end();
  }));

  router.get('/users', admin, wrap(async (req, res) => res.json(await store.db.query('SELECT id, username, role, created_at FROM users ORDER BY username'))));
  router.post('/users', admin, wrap(async (req, res) => {
    const body = check(Joi.object({ username, password: password.required(), role: Joi.string().valid('viewer', 'operator', 'admin').required() }), req.body);
    res.status(201).json(await auth.createUser(body));
  }));
  router.delete('/users/:id', admin, wrap(async (req, res) => {
    const target = check(id, req.params).id;
    if (target === req.user.id) throw new HttpError(400, 'You cannot delete your own account');
    await store.db.query('DELETE FROM users WHERE id = $1::int', [target]);
    res.status(204).end();
  }));

  router.get('/meta', (req, res) => res.json({
    metrics: METRICS, deviceTypes: TYPES, faults: FAULTS, demo: config.demoMode, simulator: Boolean(simulator), thisComputer: Boolean(computer),
    pollIntervalSeconds: config.pollIntervalMs / 1000, database: databaseKind, webhook: Boolean(config.alertWebhookUrl), lastRound: monitor.lastRound,
  }));

  router.get('/devices', wrap(async (req, res) => res.json((await store.devices()).map((d) => present(d, req.user)))));
  router.get('/devices/:id', wrap(async (req, res) => {
    const device = await find(req.params.id);
    res.json({ ...present(device, req.user), forecasts: await forecasts([device]) });
  }));
  router.post('/devices', admin, wrap(async (req, res) => {
    const body = check(newDevice, req.body);
    if (await store.device(body.id)) throw new HttpError(409, 'A device with that ID already exists');
    await checkParent(body.id, body.parent_id);
    res.status(201).json(present(await store.saveDevice(body), req.user));
    broadcast({ type: 'round' });
  }));
  router.put('/devices/:id', admin, wrap(async (req, res) => {
    const existing = await find(req.params.id);
    const body = check(editedDevice, req.body);
    await checkParent(existing.id, body.parent_id);
    // Simulated devices keep their address, or they would stop answering.
    const address = existing.simulated ? { host: existing.host, port: existing.port, community: existing.community } : {};
    res.json(present(await store.saveDevice({ ...existing, ...body, ...address }), req.user));
    broadcast({ type: 'round' });
  }));
  router.delete('/devices/:id', admin, wrap(async (req, res) => {
    const device = await find(req.params.id);
    await store.deleteDevice(device.id);
    alerts.forget(device.id);
    monitor.states.delete(device.id);
    res.status(204).end();
    broadcast({ type: 'round' });
  }));

  router.get('/series', wrap(async (req, res) => {
    const query = check(Joi.object({ devices: Joi.string().max(2000).required(), metric: Joi.string().valid(...Object.keys(METRICS)).required(), range }), req.query);
    const deviceIds = query.devices.split(',').filter(Boolean).slice(0, 50);
    res.json(await store.series({ deviceIds, metric: query.metric, range: query.range }));
  }));

  router.get('/overview', wrap(async (req, res) => {
    const devices = await store.devices();
    const [open, traffic, trends] = await Promise.all([alerts.list(), store.total({ metric: 'traffic_in', range: '24h' }), forecasts(devices)]);
    const views = devices.map((d) => ({ id: d.id, name: d.name, type: d.type, enabled: d.enabled, ...monitor.view(d.id) }));
    const count = (status) => views.filter((v) => v.enabled && v.status === status).length;
    const sum = (metric) => views.reduce((total, v) => total + (v.metrics[metric] || 0), 0);
    res.json({
      devices: { total: views.filter((v) => v.enabled).length, up: count('up'), down: count('down') },
      trafficIn: sum('traffic_in'), trafficOut: sum('traffic_out'),
      alerts: open, traffic, forecasts: trends,
      busiest: views.filter((v) => v.metrics.cpu != null).sort((a, b) => b.metrics.cpu - a.metrics.cpu).slice(0, 6)
        .map(({ id: deviceId, name, type, metrics }) => ({ id: deviceId, name, type, cpu: metrics.cpu, memory: metrics.memory })),
    });
  }));

  router.get('/topology', wrap(async (req, res) => {
    const devices = await store.devices();
    const known = new Set(devices.map((d) => d.id));
    res.json({
      nodes: devices.map((d) => { const v = present(d, req.user); return { id: d.id, name: d.name, type: d.type, location: d.location, status: d.enabled ? v.status : 'paused', metrics: v.metrics, fault: v.fault }; }),
      links: devices.filter((d) => known.has(d.parent_id)).map((d) => {
        const { status, metrics } = monitor.view(d.id);
        return { source: d.parent_id, target: d.id, up: status !== 'down', utilization: metrics.utilization ?? null, bps: metrics.traffic_in ?? null };
      }),
    });
  }));

  router.get('/alerts', wrap(async (req, res) => {
    const query = check(Joi.object({ status: Joi.string().valid('open', 'resolved', 'all').default('open'), device: text.default(null) }), req.query);
    res.json(await alerts.list({ status: query.status, deviceId: query.device }));
  }));
  router.post('/alerts/:id/acknowledge', operator, wrap(async (req, res) => {
    const alert = await alerts.acknowledge(check(id, req.params).id, req.user.username);
    if (!alert) throw new HttpError(409, 'This alert is already acknowledged or resolved');
    res.json(alert);
  }));

  router.get('/rules', wrap(async (req, res) => res.json(await alerts.rules())));
  const ruleValues = (r) => [r.name, r.metric, r.operator, r.threshold, r.for_seconds, r.severity, r.device_type, r.enabled];
  router.post('/rules', admin, wrap(async (req, res) => {
    const [row] = await store.db.query(
      'INSERT INTO alert_rules (name, metric, operator, threshold, for_seconds, severity, device_type, enabled) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
      ruleValues(check(rule, req.body)),
    );
    res.status(201).json(row);
  }));
  router.put('/rules/:id', admin, wrap(async (req, res) => {
    const [row] = await store.db.query(
      'UPDATE alert_rules SET name = $1, metric = $2, operator = $3, threshold = $4, for_seconds = $5, severity = $6, device_type = $7, enabled = $8 WHERE id = $9::int RETURNING *',
      [...ruleValues(check(rule, req.body)), check(id, req.params).id],
    );
    if (!row) throw new HttpError(404, 'Rule not found');
    res.json(row);
  }));
  router.delete('/rules/:id', admin, wrap(async (req, res) => {
    await store.db.query('DELETE FROM alert_rules WHERE id = $1::int', [check(id, req.params).id]);
    res.status(204).end();
  }));

  router.get('/report', wrap(async (req, res) => {
    const query = check(Joi.object({ range, format: Joi.string().valid('json', 'csv').default('json') }), req.query);
    const rows = await store.report({ range: query.range });
    if (query.format === 'json') return res.json(rows);
    const columns = ['id', 'name', 'type', 'location', 'availability', 'latency', 'cpu', 'cpu_peak', 'memory', 'utilization_peak'];
    const lines = rows.map((r) => columns.map((c) => csvCell(typeof r[c] === 'number' ? Number(r[c].toFixed(3)) : r[c])).join(','));
    return res.type('text/csv').attachment(`cloudnet-report-${query.range}.csv`).send([columns.join(','), ...lines].join('\r\n'));
  }));

  router.post('/faults', operator, wrap(async (req, res) => {
    if (!simulator) throw new HttpError(404, 'Faults can only be simulated in demo mode');
    const body = check(Joi.object({ device: text.required(), type: Joi.string().valid(...Object.keys(FAULTS)).required(), seconds: Joi.number().integer().min(30).max(600).default(180) }), req.body);
    const fault = simulator.inject(body.device, body.type, body.seconds);
    if (!fault) throw new HttpError(400, 'Faults only work on simulated devices');
    res.status(201).json(fault);
    broadcast({ type: 'round' });
  }));
  router.delete('/faults/:device', operator, wrap(async (req, res) => {
    simulator?.clear(req.params.device);
    res.status(204).end();
    broadcast({ type: 'round' });
  }));

  router.use((req, res, next) => next(new HttpError(404, 'No such endpoint')));
  return router;
}

module.exports = { createApi, csvCell };
