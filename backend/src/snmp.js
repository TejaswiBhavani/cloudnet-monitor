const snmp = require('net-snmp');
const oids = require('./oids');

const toBigInt = (value) => (Buffer.isBuffer(value) ? BigInt(`0x${value.toString('hex') || '0'}`) : BigInt(value));
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const lastPart = (oid) => Number(oid.slice(oid.lastIndexOf('.') + 1));

function get(session, list) {
  return new Promise((resolve, reject) => {
    session.get(list, (error, varbinds) => {
      if (error) reject(error);
      else resolve(varbinds.map((v) => (snmp.isVarbindError(v) ? null : v.value)));
    });
  });
}

/** Reads one table column and returns a map of row index to raw value. */
function column(session, oid) {
  return new Promise((resolve, reject) => {
    const rows = new Map();
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const v of varbinds) if (!snmp.isVarbindError(v)) rows.set(lastPart(v.oid), v.value);
      },
      (error) => (error ? reject(error) : resolve(rows)),
    );
  });
}

async function readInterfaces(session) {
  const names = await column(session, `${oids.ifTable}.2`);
  if (!names.size) return [];
  const read = (table, number) => column(session, `${table}.${number}`);
  const at = Date.now();
  const [speed, admin, oper, in32, out32, inErrors, outErrors, in64, out64, highSpeed] = await Promise.all([
    read(oids.ifTable, 5), read(oids.ifTable, 7), read(oids.ifTable, 8), read(oids.ifTable, 10), read(oids.ifTable, 16),
    read(oids.ifTable, 14), read(oids.ifTable, 20), read(oids.ifXTable, 6), read(oids.ifXTable, 10), read(oids.ifXTable, 15),
  ]);
  return [...names].map(([index, name]) => {
    const wide = in64.has(index) && out64.has(index);
    const octets = (narrow, high) => {
      const value = wide ? high.get(index) : narrow.get(index);
      return value === undefined ? null : toBigInt(value);
    };
    return {
      index,
      name: name.toString(),
      at,
      bits: wide ? 64 : 32,
      speed: highSpeed.get(index) > 0 ? highSpeed.get(index) * 1e6 : Number(speed.get(index) || 0),
      adminUp: admin.get(index) === 1,
      up: oper.get(index) === 1,
      inOctets: octets(in32, in64),
      outOctets: octets(out32, out64),
      errors: toBigInt(inErrors.get(index) || 0) + toBigInt(outErrors.get(index) || 0),
    };
  });
}

async function hostResources(session) {
  const [loads, types, sizes, used] = await Promise.all([
    column(session, oids.hrProcessorLoad), column(session, `${oids.hrStorage}.2`),
    column(session, `${oids.hrStorage}.5`), column(session, `${oids.hrStorage}.6`),
  ]);
  const ram = [...types].find(([, type]) => type.toString() === oids.hrStorageRam)?.[0];
  return {
    cpu: loads.size ? mean([...loads.values()]) : null,
    memory: sizes.get(ram) > 0 ? (used.get(ram) / sizes.get(ram)) * 100 : null,
  };
}

async function ciscoResources(session) {
  const [cpu, used, free] = await Promise.all([
    column(session, oids.ciscoCpu5Sec), column(session, oids.ciscoMemoryUsed), column(session, oids.ciscoMemoryFree),
  ]);
  const sum = (rows) => [...rows.values()].reduce((a, b) => a + b, 0);
  const total = sum(used) + sum(free);
  return { cpu: cpu.size ? mean([...cpu.values()]) : null, memory: total ? (sum(used) / total) * 100 : null };
}

/** Polls one device. Throws when it does not answer. */
async function collect(device, { timeoutMs = 1500, retries = 1 } = {}) {
  const session = snmp.createSession(device.host, device.community, {
    port: device.port,
    timeout: timeoutMs,
    retries,
    version: device.snmp_version === '1' ? snmp.Version1 : snmp.Version2c,
  });
  // Without a listener, a socket problem such as an unknown host name would crash the process.
  let socketError = null;
  session.on('error', (error) => { socketError = error; });
  try {
    const started = process.hrtime.bigint();
    const [description, ticks] = await get(session, [`${oids.sysDescr}.0`, `${oids.sysUpTime}.0`]);
    const latency = Number(process.hrtime.bigint() - started) / 1e6;
    const interfaces = await readInterfaces(session);
    const [first, second] = device.vendor === 'cisco' ? [ciscoResources, hostResources] : [hostResources, ciscoResources];
    let resources = await first(session);
    if (resources.cpu === null && resources.memory === null) resources = await second(session);
    return { latency, description: description?.toString() || '', uptime: ticks === null ? null : ticks / 100, interfaces, ...resources };
  } catch (error) {
    throw socketError || error;
  } finally {
    session.close();
  }
}

module.exports = { collect, column };
