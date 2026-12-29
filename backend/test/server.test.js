const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { createServer } = require('../src/app');
const { loadConfig } = require('../src/config');
const { csvCell } = require('../src/api');

process.env.LOG_LEVEL = 'error';
require('../src/logger').level = 'error';

// Set TEST_DATABASE_URL to run the same tests against a real, empty PostgreSQL database.
const settings = (extra = {}) => ({
  ...loadConfig({ ADMIN_PASSWORD: 'correct horse', JWT_SECRET: 'test', PROMETHEUS_TOKEN: 'scrape', SNMP_TIMEOUT_MS: '200', DATABASE_URL: process.env.TEST_DATABASE_URL }),
  embeddedDataDir: null, monitorThisComputer: false, simulatorPort: 26100, frontendDir: '/does-not-exist', ...extra,
});

test('the whole system, over real SNMP', async (t) => {
  const app = await createServer(settings());
  await new Promise((resolve) => { app.server.listen(0, resolve); });
  const base = `http://localhost:${app.server.address().port}`;
  t.after(() => app.close());

  const call = async (method, path, { token, body } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, data, headers: response.headers };
  };
  const admin = (await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'correct horse' } })).data.token;
  const demo = (await call('POST', '/api/auth/demo')).data.token;
  const rounds = async (n) => { for (let i = 0; i < n; i += 1) { await new Promise((r) => { setTimeout(r, 250); }); await app.monitor.round(); } };
  await rounds(2);

  await t.test('polls every simulated device', async () => {
    const { data } = await call('GET', '/api/overview', { token: demo });
    assert.deepEqual(data.devices, { total: 12, up: 12, down: 0 });
    assert.ok(data.trafficIn > 1e9);
    assert.equal(data.alerts.length, 0);
    assert.ok(data.forecasts.some((f) => f.deviceId === 'db-01' && f.metric === 'memory'));
  });

  await t.test('measures what the device is really doing', async () => {
    const { data } = await call('GET', '/api/devices/web-01', { token: demo });
    const real = app.simulator.reading('web-01', Date.now(), { live: true });
    assert.ok(Math.abs(data.metrics.cpu - real.cpu) < 2);
    assert.ok(Math.abs(data.metrics.memory - real.memory) < 1);
    assert.ok(Math.abs(data.interfaces[0].inBps / 1e9 - real.load) < real.load * 0.6);
  });

  await t.test('sign-in rules', async () => {
    assert.equal((await call('GET', '/api/devices')).status, 401);
    assert.equal((await call('GET', '/api/devices', { token: 'nonsense' })).status, 401);
    assert.equal((await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong' } })).status, 401);
    assert.equal((await call('POST', '/api/auth/login', { body: { username: 'nobody', password: 'wrong' } })).status, 401);
  });

  await t.test('the demo visitor cannot change or see private things', async () => {
    for (const [method, path] of [['POST', '/api/devices'], ['PUT', '/api/devices/web-01'], ['DELETE', '/api/devices/web-01'], ['POST', '/api/rules'], ['PUT', '/api/rules/1'], ['DELETE', '/api/rules/1'], ['GET', '/api/users'], ['POST', '/api/users'], ['DELETE', '/api/users/1'], ['POST', '/api/auth/password']]) {
      assert.equal((await call(method, path, { token: demo, body: method === 'GET' ? undefined : {} })).status, 403, `${method} ${path}`);
    }
    assert.equal((await call('GET', '/api/devices/web-01', { token: demo })).data.community, undefined);
    assert.equal((await call('GET', '/api/devices/web-01', { token: admin })).data.community, 'public');
  });

  await t.test('an outage gives one critical alert and names it as the cause of the rest', async () => {
    assert.equal((await call('POST', '/api/faults', { token: demo, body: { device: 'dc-sw-01', type: 'outage' } })).status, 201);
    await rounds(1);
    assert.equal((await call('GET', '/api/alerts', { token: demo })).data.length, 0, 'one missed poll is not an outage');
    await rounds(1);
    const { data } = await call('GET', '/api/alerts', { token: demo });
    assert.equal(data.length, 5);
    assert.deepEqual(data.filter((a) => a.severity === 'critical').map((a) => a.device_id), ['dc-sw-01']);
    assert.ok(data.filter((a) => a.device_id !== 'dc-sw-01').every((a) => a.cause_device_id === 'dc-sw-01'));

    const main = data.find((a) => a.device_id === 'dc-sw-01');
    assert.equal((await call('POST', `/api/alerts/${main.id}/acknowledge`, { token: demo })).data.acknowledged_by, 'demo');
    assert.equal((await call('POST', `/api/alerts/${main.id}/acknowledge`, { token: demo })).status, 409);
  });

  await t.test('alerts close by themselves after recovery, and the report shows the outage', async () => {
    await call('DELETE', '/api/faults/dc-sw-01', { token: demo });
    await rounds(2);
    assert.equal((await call('GET', '/api/alerts', { token: demo })).data.length, 0);
    assert.equal((await call('GET', '/api/alerts?status=resolved', { token: demo })).data.length, 5);
    const { data } = await call('GET', '/api/report?range=1h', { token: demo });
    assert.ok(data.find((r) => r.id === 'web-01').availability < 100);
    assert.equal(data.find((r) => r.id === 'core-sw-01').availability, 100);
  });

  await t.test('rules open alerts, and turning one off closes them', async () => {
    const rule = { name: 'Any memory', metric: 'memory', operator: '>', threshold: 1, for_seconds: 0, severity: 'info', device_type: 'router' };
    const created = await call('POST', '/api/rules', { token: admin, body: rule });
    assert.equal(created.status, 201);
    await rounds(1);
    assert.deepEqual((await call('GET', '/api/alerts', { token: demo })).data.map((a) => a.device_id), ['edge-rtr-01']);
    assert.equal((await call('PUT', `/api/rules/${created.data.id}`, { token: admin, body: { ...rule, enabled: false } })).status, 200);
    await rounds(1);
    assert.equal((await call('GET', '/api/alerts', { token: demo })).data.length, 0);
    assert.equal((await call('POST', '/api/rules', { token: admin, body: { ...rule, operator: '; DROP TABLE' } })).status, 400);
    assert.equal((await call('DELETE', `/api/rules/${created.data.id}`, { token: admin })).status, 204);
  });

  await t.test('devices can be added, edited and deleted, with checks', async () => {
    const device = { id: 'lab-1', name: 'Lab', host: '127.0.0.1', port: 26199, type: 'server', community: 'secret', parent_id: 'floor1-sw-01' };
    assert.equal((await call('POST', '/api/devices', { token: admin, body: device })).status, 201);
    assert.equal((await call('POST', '/api/devices', { token: admin, body: device })).status, 409);
    assert.equal((await call('POST', '/api/devices', { token: admin, body: { ...device, id: 'lab-2', host: 'not a host!' } })).status, 400);
    assert.equal((await call('POST', '/api/devices', { token: admin, body: { ...device, id: 'lab-2', parent_id: 'missing' } })).status, 400);
    const core = (await call('GET', '/api/devices/core-sw-01', { token: admin })).data;
    const loop = await call('PUT', '/api/devices/core-sw-01', { token: admin, body: { name: core.name, host: core.host, type: core.type, parent_id: 'lab-1' } });
    assert.equal(loop.status, 400, 'a device cannot sit behind itself');
    const edited = await call('PUT', '/api/devices/lab-1', { token: admin, body: { name: 'Lab server', host: '127.0.0.1', port: 26199, type: 'server', parent_id: null } });
    assert.equal(edited.data.name, 'Lab server');
    assert.equal(edited.data.community, 'secret', 'leaving the community out keeps it');
    await rounds(2);
    assert.equal((await call('GET', '/api/devices/lab-1', { token: admin })).data.status, 'down');
    assert.equal((await call('DELETE', '/api/devices/lab-1', { token: admin })).status, 204);
    assert.equal((await call('GET', '/api/devices/lab-1', { token: admin })).status, 404);
    await rounds(1);
    assert.equal((await call('GET', '/api/alerts', { token: admin })).data.length, 0);
  });

  await t.test('accounts: add, sign in, change password, delete', async () => {
    const created = await call('POST', '/api/users', { token: admin, body: { username: 'sam', password: 'a long password', role: 'viewer' } });
    assert.equal(created.status, 201);
    assert.equal(created.data.password_hash, undefined);
    const sam = (await call('POST', '/api/auth/login', { body: { username: 'sam', password: 'a long password' } })).data.token;
    assert.equal((await call('POST', '/api/faults', { token: sam, body: {} })).status, 403);
    assert.equal((await call('POST', '/api/auth/password', { token: sam, body: { current: 'wrong', next: 'another password' } })).status, 400);
    assert.equal((await call('POST', '/api/auth/password', { token: sam, body: { current: 'a long password', next: 'another password' } })).status, 204);
    assert.equal((await call('POST', '/api/auth/login', { body: { username: 'sam', password: 'another password' } })).status, 200);
    assert.equal((await call('DELETE', `/api/users/${created.data.id}`, { token: admin })).status, 204);
    assert.equal((await call('GET', '/api/devices', { token: sam })).status, 401, 'a deleted account stops working at once');
  });

  await t.test('old samples are averaged without losing history', async () => {
    const now = Date.now();
    const old = now - 3 * 3600000;
    await app.store.addSamples([10, 20, 30].map((value, i) => ({ deviceId: 'web-01', metric: 'errors', t: Math.floor(old / 300000) * 300000 + i * 1000, value })));
    await app.store.compact(now);
    const rows = await app.store.db.query("SELECT value FROM samples WHERE device_id = 'web-01' AND metric = 'errors' AND rolled_up AND value > 0");
    assert.deepEqual(rows.map((r) => r.value), [20]);
    assert.equal((await app.store.db.query('SELECT count(*)::int AS n FROM samples WHERE NOT rolled_up AND ts < $1::timestamptz', [new Date(now - 7.6e6).toISOString()]))[0].n, 0);
  });

  await t.test('series, CSV, health and Prometheus output', async () => {
    const series = await call('GET', '/api/series?devices=web-01,db-01&metric=cpu&range=24h', { token: demo });
    assert.deepEqual([...new Set(series.data.map((p) => p.deviceId))].sort(), ['db-01', 'web-01']);
    assert.equal((await call('GET', "/api/series?devices=web-01&metric=cpu'--&range=24h", { token: demo })).status, 400);
    const csv = await call('GET', '/api/report?format=csv', { token: demo });
    assert.equal(csv.data.split('\r\n').length, 13);
    assert.equal((await call('GET', '/health')).data.status, 'healthy');
    assert.equal((await call('GET', '/metrics')).status, 401);
    assert.match((await call('GET', '/metrics', { token: 'scrape' })).data, /cloudnet_cpu\{device="web-01",type="server"\} \d+/);
  });

  await t.test('the live connection needs a valid token', async () => {
    const open = (token) => new Promise((resolve) => {
      const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
      const seen = [];
      socket.on('open', () => socket.send(JSON.stringify({ token })));
      socket.on('message', (data) => { seen.push(JSON.parse(data).type); if (seen.includes('round')) { socket.close(); resolve(seen); } });
      socket.on('close', (code) => resolve(code));
    });
    const good = open(demo);
    assert.equal(await open('bad'), 4401);
    await rounds(1);
    assert.deepEqual(await good, ['ready', 'round']);
  });
});

test('without demo mode there is no demo account and no simulated network', async (t) => {
  if (process.env.TEST_DATABASE_URL) return t.skip('needs its own empty database');
  const app = await createServer(settings({ demoMode: false }));
  await new Promise((resolve) => { app.server.listen(0, resolve); });
  t.after(() => app.close());
  const response = await fetch(`http://localhost:${app.server.address().port}/api/auth/demo`, { method: 'POST' });
  assert.equal(response.status, 404);
  assert.deepEqual(await app.store.devices(), []);
  await app.monitor.round();
  return undefined;
});

test('CSV cells are quoted and cannot run as formulas', () => {
  assert.equal(csvCell('a, "b"'), '"a, ""b"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell(-4.5), '-4.5');
  assert.equal(csvCell(null), '');
});
