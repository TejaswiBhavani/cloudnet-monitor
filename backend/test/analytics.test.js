const test = require('node:test');
const assert = require('node:assert/strict');
const { counterRate, Baseline, forecast, rootCause } = require('../src/analytics');

test('counterRate', async (t) => {
  await t.test('divides the difference by the time', () => assert.equal(counterRate(100n, 1100n, 10), 100));
  await t.test('follows a 32-bit counter that rolled over', () => assert.equal(counterRate(4294967290n, 10n, 1, 32), 16));
  await t.test('gives nothing when a 64-bit counter went backwards', () => assert.equal(counterRate(500n, 10n, 1, 64), null));
  await t.test('gives nothing without a previous reading or any time passing', () => {
    assert.equal(counterRate(undefined, 10n, 1), null);
    assert.equal(counterRate(1n, 10n, 0), null);
  });
  await t.test('stays exact for counters too large for normal numbers', () => {
    assert.equal(counterRate(2n ** 63n, 2n ** 63n + 7n, 1), 7);
  });
});

test('Baseline', async (t) => {
  const trained = () => {
    const b = new Baseline({ floor: 2 });
    for (let i = 0; i < 100; i += 1) b.add(40 + (i % 3));
    return b;
  };
  await t.test('accepts normal values', () => assert.equal(trained().add(42).anomalous, false));
  await t.test('ignores one odd reading', () => {
    const b = trained();
    assert.equal(b.add(95).anomalous, false);
    assert.equal(b.add(41).anomalous, false);
  });
  await t.test('reports a lasting change, then recovers', () => {
    const b = trained();
    b.add(95); b.add(95);
    assert.equal(b.add(95).anomalous, true);
    b.add(41); b.add(41);
    assert.equal(b.add(41).anomalous, false);
  });
  await t.test('stays quiet until it has seen enough', () => {
    const b = new Baseline();
    for (let i = 0; i < 10; i += 1) assert.equal(b.add(i % 2 ? 0 : 100).anomalous, false);
  });
});

test('forecast', async (t) => {
  const points = (fn, n = 48) => Array.from({ length: n }, (_, i) => ({ t: i * 1800000, value: fn(i / 2) }));
  await t.test('finds when a steady climb reaches the limit', () => {
    const result = forecast(points((h) => 50 + h), 90);
    assert.ok(Math.abs(result.perHour - 1) < 1e-9);
    assert.ok(Math.abs(result.hoursToLimit - 16.5) < 1e-6);
  });
  await t.test('says nothing for flat, falling, noisy or too little data', () => {
    assert.equal(forecast(points(() => 50), 90), null);
    assert.equal(forecast(points((h) => 80 - h), 90), null);
    assert.equal(forecast(points((h) => 50 + 20 * Math.sin(h * 3) + h / 50), 90), null);
    assert.equal(forecast(points((h) => 50 + h, 5), 90), null);
  });
});

test('rootCause', async (t) => {
  const parents = new Map([['core', null], ['switch', 'core'], ['server', 'switch']]);
  const down = (...ids) => (id) => ids.includes(id);
  await t.test('blames the highest device that is down', () => assert.equal(rootCause('server', parents, down('core', 'switch', 'server')), 'core'));
  await t.test('finds no other cause when everything above is up', () => assert.equal(rootCause('server', parents, down('server')), null));
  await t.test('does not hang on a loop', () => assert.equal(rootCause('a', new Map([['a', 'b'], ['b', 'a']]), down('b')), 'b'));
});
