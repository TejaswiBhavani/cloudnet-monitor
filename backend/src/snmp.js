const dns = require('dns/promises');
const net = require('net');
const snmp = require('net-snmp');
const oids = require('./oids');
const { readResources } = require('./resources');

const toBigInt = (value) => (Buffer.isBuffer(value) ? BigInt(`0x${value.toString('hex') || '0'}`) : BigInt(value));
// Windows ends names with a zero byte.
const clean = (value) => (value ?? '').toString().replaceAll('\0', '').trim();

// SNMP v1 has no "missing value" answer. It reports an error instead, also at the end of the device's data.
const isMissing = (error) => error.name === 'RequestFailedError' && error.status === snmp.ErrorStatus.NoSuchName;

function get(session, list) {
  return new Promise((resolve, reject) => {
    session.get(list, (error, varbinds) => {
      if (error && isMissing(error)) resolve(list.map(() => null)); // It answered, but lacks one of these.
      else if (error) reject(error);
      else resolve(varbinds.map((v) => (snmp.isVarbindError(v) ? null : v.value)));
    });
  });
}

/** Reads one table column and returns a map from the row's index, as text, to its raw value. */
function column(session, oid) {
  return new Promise((resolve, reject) => {
    const rows = new Map();
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const v of varbinds) {
          const row = v.oid.slice(oid.length + 1);
          // Faulty devices can repeat rows or never report the end. Returning true stops the walk.
          if (snmp.isVarbindError(v) || rows.has(row)) return true;
          if (v.value !== null) rows.set(row, v.value);
        }
        return false;
      },
      (error) => {
        if (error && !isMissing(error)) reject(error);
        else resolve(rows);
      },
    );
  });
}

// ifType numbers for interfaces that carry traffic which a physical port already counted:
// loopback, tunnels, VLANs, bridges, PPP over Ethernet, and "other" such as Null0.
const VIRTUAL_TYPES = new Set([1, 23, 24, 53, 131, 135, 136, 142, 150, 166, 209]);
const AGGREGATE = 161;
// Linux calls these Ethernet, so only the name gives them away.
const VIRTUAL_NAMES = /^(lo|br|br-.*|bridge.*|docker|veth|virbr|bond|tap|tun|wg|vmnet|dummy|ifb)\d*(@.*)?$|^(br-|veth|bridge|vlan)|\.\d+$/i;

/** Speed in bits per second, or 0 when the device does not know. */
function linkSpeed(narrow, high) {
  // More than 10 Tbps is a wrong answer that some firewalls give for virtual ports.
  if (high > 1e7) return 0;
  if (high > 0) return high * 1e6;
  const speed = Number(narrow || 0);
  if (speed === 4294967295) return 0; // "Too fast for this field", with no better value given.
  // Some agents let this 32-bit field overflow instead: 10 Gbps then reads as 1410065408.
  for (const real of [10e9, 20e9, 25e9, 40e9, 50e9, 100e9]) if (speed === real % 2 ** 32) return real;
  return speed;
}

async function readInterfaces(read) {
  const [descriptions, types] = await Promise.all([read(`${oids.ifTable}.2`), read(`${oids.ifTable}.3`)]);
  if (!descriptions.size) return [];
  const names = await read(`${oids.ifXTable}.1`);
  const at = Date.now();
  const [speed, admin, oper, in32, out32, inErrors, outErrors, in64, out64, highSpeed] = await Promise.all([
    ...[5, 7, 8, 10, 16, 14, 20].map((n) => read(`${oids.ifTable}.${n}`)), ...[6, 10, 15].map((n) => read(`${oids.ifXTable}.${n}`)),
  ]);
  return [...descriptions].map(([row, description]) => {
    const wide = in64.has(row) && out64.has(row);
    const octets = (narrow, high) => {
      const value = wide ? high.get(row) : narrow.get(row);
      return value === undefined ? null : toBigInt(value);
    };
    const name = clean(description) || clean(names.get(row)) || `Port ${row}`;
    const type = types.get(row);
    return {
      index: Number(row),
      name,
      kind: type === AGGREGATE ? 'aggregate' : VIRTUAL_TYPES.has(type) || VIRTUAL_NAMES.test(name) ? 'virtual' : 'physical',
      at,
      bits: wide ? 64 : 32,
      speed: linkSpeed(speed.get(row), highSpeed.get(row)),
      adminUp: admin.get(row) === 1,
      up: oper.get(row) === 1,
      inOctets: octets(in32, in64),
      outOctets: octets(out32, out64),
      errors: toBigInt(inErrors.get(row) || 0) + toBigInt(outErrors.get(row) || 0),
    };
  });
}

/** Opens a session, runs the work and always closes the session again. */
async function connect(device, { timeoutMs = 1500, retries = 1 } = {}, work) {
  // Look the name up first, so the response time measures the device and not the name server.
  const { address, family } = net.isIP(device.host) ? { address: device.host, family: net.isIP(device.host) } : await dns.lookup(device.host);
  const session = snmp.createSession(address, device.community, {
    port: device.port,
    timeout: timeoutMs,
    retries,
    transport: family === 6 ? 'udp6' : 'udp4',
    version: device.snmp_version === '1' ? snmp.Version1 : snmp.Version2c,
  });
  // Without a listener, a socket problem would crash the process.
  let socketError = null;
  session.on('error', (error) => { socketError = error; });
  try {
    return await work(session);
  } catch (error) {
    throw socketError || error;
  } finally {
    session.close();
  }
}

/** Asks one small question and times the answer. */
async function greet(session) {
  const started = process.hrtime.bigint();
  const [description, ticks] = await get(session, [`${oids.sysDescr}.0`, `${oids.sysUpTime}.0`]);
  return { latency: Number(process.hrtime.bigint() - started) / 1e6, description, ticks };
}

/** Polls one device. Throws when it does not answer. */
function collect(device, options) {
  return connect(device, options, async (session) => {
    const { latency, description, ticks } = await greet(session);
    const read = (oid) => column(session, oid);
    const objectId = (await read(oids.sysObjectId)).get('0');
    const interfaces = await readInterfaces(read);
    const resources = await readResources(read, objectId, device.vendor);
    return { latency, description: clean(description), uptime: ticks === null ? null : ticks / 100, interfaces, ...resources };
  });
}

/** The fastest of a few answers, in milliseconds; stops early once one is fast enough. A device that is really slow is slow every time. */
function responseTime(device, options, { tries = 3, pauseMs = 120, enough = 0 } = {}) {
  return connect(device, options, async (session) => {
    let fastest = Infinity;
    for (let i = 0; i < tries && fastest > enough; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      fastest = Math.min(fastest, (await greet(session)).latency);
    }
    return fastest;
  });
}

module.exports = { collect, responseTime, linkSpeed };
