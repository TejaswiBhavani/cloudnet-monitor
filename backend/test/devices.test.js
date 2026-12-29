const test = require('node:test');
const assert = require('node:assert/strict');
const oids = require('../src/oids');
const { readResources } = require('../src/resources');
const { linkSpeed, collect } = require('../src/snmp');
const { Monitor } = require('../src/monitor');
const { Computer } = require('../src/computer');

require('../src/logger').level = 'error';

/** Stands in for a device: { column: { row: value } }. */
const device = (tables) => async (oid) => new Map(Object.entries(tables[oid] || {}));
const maker = (number) => `1.3.6.1.4.1.${number}.1.1`;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05, `${actual} is not about ${expected}`);

// The values below were seen on real devices.
test('CPU and memory of real makers', async (t) => {
  await t.test('Cisco: the main memory pool only, and the one-minute average', async () => {
    const result = await readResources(device({
      [`${oids.ciscoCpu}.6`]: { 1: 67 }, [`${oids.ciscoCpu}.7`]: { 1: 63 },
      [`${oids.ciscoPool}.2`]: { 1: 'Processor', 2: 'I/O' }, [`${oids.ciscoPool}.5`]: { 1: 114, 2: 750 }, [`${oids.ciscoPool}.6`]: { 1: 886, 2: 250 },
    }), maker(9), 'generic');
    assert.equal(result.cpu, 63);
    near(result.memory, 11.4);
  });
  await t.test('Cisco ASA: ignores 32-bit memory values that overflowed', async () => {
    const pool = { [`${oids.ciscoEnhancedPool}.3`]: { 1.1: 'System memory' }, [`${oids.ciscoEnhancedPool}.7`]: { 1.1: 1943958544 }, [`${oids.ciscoEnhancedPool}.8`]: { 1.1: 920429430 } };
    assert.equal((await readResources(device({ ...pool, [`${oids.ciscoEnhancedPool}.19`]: { 1.1: 1 } }), maker(9))).memory, null);
    near((await readResources(device(pool), maker(9))).memory, 67.9);
  });
  await t.test('HP ProCurve', async () => {
    const result = await readResources(device({ [oids.hpCpu]: { 0: 42 }, [`${oids.hpMemory}.5`]: { 1: 11337704 }, [`${oids.hpMemory}.7`]: { 1: 1668732 } }), maker(11));
    assert.equal(result.cpu, 42);
    near(result.memory, 14.7);
  });
  await t.test('FortiGate', async () => {
    assert.deepEqual(await readResources(device({ [`${oids.fortinetSystem}.3`]: { 0: 42 }, [`${oids.fortinetSystem}.4`]: { 0: 23 } }), maker(12356)), { cpu: 42, memory: 23 });
  });
  await t.test('Juniper: the routing engine, without empty slots', async () => {
    const result = await readResources(device({ [`${oids.juniperOperating}.8`]: { '7.1.0.0': 5, '9.1.0.0': 17, '9.2.0.0': 0 }, [`${oids.juniperOperating}.11`]: { '7.1.0.0': 90, '9.1.0.0': 44, '9.2.0.0': 0 } }), maker(2636));
    assert.deepEqual(result, { cpu: 17, memory: 44 });
  });
  await t.test('Linux and BSD: disk cache is not used memory', async () => {
    const result = await readResources(device({
      [oids.hrProcessorLoad]: { 1: 3, 2: 5 }, [`${oids.unixMemory}.5`]: { 0: 4146732 }, [`${oids.unixMemory}.6`]: { 0: 1000000 }, [`${oids.unixMemory}.14`]: { 0: 146732 }, [`${oids.unixMemory}.15`]: { 0: 2000000 },
    }), maker(8072));
    assert.equal(result.cpu, 4);
    near(result.memory, 24.1);
  });
  await t.test('an unknown device gives nothing instead of a wrong number', async () => {
    assert.deepEqual(await readResources(device({}), null, 'generic'), { cpu: null, memory: null });
  });
});

test('link speeds that real devices report wrongly', () => {
  assert.equal(linkSpeed(1000000000, 1000), 1e9);
  assert.equal(linkSpeed(1410065408, undefined), 10e9, 'an overflowed 10 Gbps');
  assert.equal(linkSpeed(4294967295, undefined), 0, '"too fast to say"');
  assert.equal(linkSpeed(0, 4294901759), 0, 'an impossible speed');
});

test('traffic on a VLAN or bundle is not counted a second time', async () => {
  const port = (index, kind) => ({ index, name: String(index), kind, bits: 64, speed: 1e6, up: true, adminUp: true, errors: 0n });
  let octets = 0n;
  const poll = async () => {
    octets += 100000n;
    return { latency: 1, cpu: 1, memory: 1, uptime: 1, description: '', interfaces: ['physical', 'virtual', 'aggregate'].map((kind, i) => ({ ...port(i, kind), at: Number(octets) / 100, inOctets: octets, outOctets: 0n })) };
  };
  const monitor = new Monitor({ config: {}, poll });
  await monitor.pollDevice({ id: 'a' });
  await monitor.pollDevice({ id: 'a' });
  assert.equal(monitor.view('a').metrics.traffic_in, 800000);
});

test('this computer can be monitored, and a walk past its last value ends', async (t) => {
  const computer = new Computer({ port: 26500 });
  await computer.start();
  t.after(() => computer.stop());
  for (const snmp_version of ['2c', '1']) {
    const reading = await collect({ ...computer.device(), snmp_version });
    assert.ok(reading.memory > 0 && reading.memory <= 100);
    assert.ok(reading.cpu >= 0 && reading.cpu <= 100);
    assert.ok(reading.uptime > 0);
    assert.ok(reading.interfaces.length > 0);
  }
});

test('a pause of the monitor itself does not count as a slow device', async () => {
  const first = { fast: 5, stalled: 110, slow: 270, silent: 150 };
  const again = { stalled: 6, slow: 260 };
  const timed = [];
  const saved = [];
  const devices = Object.keys(first).map((id) => ({ id, enabled: true }));
  const monitor = new Monitor({
    store: { devices: async () => devices, addSamples: async (samples) => saved.push(...samples) },
    alerts: { evaluate: async () => {} },
    config: { maxConcurrentPolls: 2, pollIntervalMs: 15000, snmpTimeoutMs: 100 },
    poll: async ({ id }) => ({ latency: first[id], cpu: 1, memory: 1, uptime: 1, description: '', interfaces: [] }),
    time: async ({ id }) => { timed.push(id); if (!again[id]) throw new Error('No answer'); return again[id]; },
  });
  await monitor.round();
  const latency = Object.fromEntries(saved.filter((s) => s.metric === 'latency').map((s) => [s.deviceId, s.value]));
  assert.deepEqual(latency, { fast: 5, stalled: 6, slow: 260, silent: 150 });
  assert.equal(monitor.view('stalled').metrics.latency, 6);
  assert.deepEqual(timed.sort(), ['silent', 'slow', 'stalled']);
});
