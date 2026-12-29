const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/app');
const { loadConfig } = require('../src/config');

require('../src/logger').level = 'error';

const start = async (extra) => {
  const app = await createServer({ ...loadConfig({}), demoMode: false, monitorThisComputer: false, frontendDir: '/none', embeddedDataDir: null, ...extra });
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  const call = async (method, route, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api${route}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  };
  return { app, call };
};
const me = { username: 'Tejas', password: 'a good password' };

test('the first person creates the account, and it survives a restart', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudnet-'));
  const first = await start({ embeddedDataDir: folder });
  assert.equal((await first.call('GET', '/status')).data.setup, true);
  assert.equal((await first.call('POST', '/auth/setup', { ...me, password: 'short' })).status, 400);
  const created = await first.call('POST', '/auth/setup', me);
  assert.equal(created.status, 201);
  assert.equal(created.data.user.role, 'admin');
  assert.equal((await first.call('GET', '/status')).data.setup, false);
  assert.equal((await first.call('POST', '/auth/setup', { ...me, username: 'other' })).status, 403, 'only once');
  await first.app.close();

  const second = await start({ embeddedDataDir: folder });
  t.after(async () => {
    await second.app.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  assert.equal((await second.call('GET', '/auth/me', undefined, { Authorization: `Bearer ${created.data.token}` })).status, 200, 'still signed in');
  assert.equal((await second.call('POST', '/auth/login', { username: ' TEJAS ', password: me.password })).status, 200, 'capitals and spaces do not matter');
  assert.equal(await second.app.auth.setPassword('tejas', 'a new password'), true);
  assert.equal((await second.call('POST', '/auth/login', me)).status, 401);
  assert.equal((await second.call('POST', '/auth/login', { ...me, password: 'a new password' })).status, 200);
});

test('strangers cannot create the first account', async (t) => {
  const local = await start();
  t.after(() => local.app.close());
  const proxied = { 'X-Forwarded-For': '203.0.113.9' };
  assert.equal((await local.call('GET', '/status', undefined, proxied)).data.setup, false);
  assert.equal((await local.call('POST', '/auth/setup', me, proxied)).status, 403);

  const hosted = await start({ allowSetup: loadConfig({ NODE_ENV: 'production' }).allowSetup, adminPassword: 'from settings' });
  t.after(() => hosted.app.close());
  assert.equal((await hosted.call('POST', '/auth/setup', me)).status, 403);
  assert.equal((await hosted.call('POST', '/auth/login', { username: 'admin', password: 'from settings' })).status, 200);
});
