/**
 * A small office network that answers real SNMP requests on localhost.
 *
 * Each device below is an SNMP agent on its own UDP port, so the monitor polls it exactly like
 * physical hardware. Only the numbers are invented: they follow a working-day curve plus noise.
 */
const snmp = require('net-snmp');
const oids = require('./oids');
const logger = require('./logger');

const HOUR = 3600000;
const GIGABIT = 1e9;
const { ObjectType, MibProviderType, MaxAccess } = snmp;

// cpu, memory: idle percentage. swing: how much the working day adds. load: busiest share of the uplink.
const FLEET = [
  { id: 'core-sw-01', name: 'Core switch', type: 'switch', vendor: 'cisco', model: 'Catalyst 9500', location: 'Server room, rack A', parent: null, cpu: 18, swing: 22, memory: 46, latency: 2, load: 0.42, speed: 10 * GIGABIT, ports: 6 },
  { id: 'edge-fw-01', name: 'Edge firewall', type: 'firewall', vendor: 'fortinet', model: 'FortiGate 100F', location: 'Server room, rack A', parent: 'core-sw-01', cpu: 24, swing: 28, memory: 58, latency: 4, load: 0.5, speed: GIGABIT, ports: 3 },
  { id: 'edge-rtr-01', name: 'Internet router', type: 'router', vendor: 'cisco', model: 'ISR 4451', location: 'Server room, rack A', parent: 'edge-fw-01', cpu: 20, swing: 24, memory: 51, latency: 6, load: 0.55, speed: GIGABIT, ports: 2 },
  { id: 'dc-sw-01', name: 'Server switch', type: 'switch', vendor: 'cisco', model: 'Nexus 9300', location: 'Server room, rack B', parent: 'core-sw-01', cpu: 15, swing: 15, memory: 40, latency: 3, load: 0.38, speed: 10 * GIGABIT, ports: 5 },
  { id: 'web-01', name: 'Web server 1', type: 'server', vendor: 'linux', model: 'Ubuntu 24.04', location: 'Server room, rack B', parent: 'dc-sw-01', cpu: 22, swing: 38, memory: 54, latency: 5, load: 0.36, speed: GIGABIT, ports: 1 },
  { id: 'web-02', name: 'Web server 2', type: 'server', vendor: 'linux', model: 'Ubuntu 24.04', location: 'Server room, rack B', parent: 'dc-sw-01', cpu: 20, swing: 36, memory: 52, latency: 5, load: 0.33, speed: GIGABIT, ports: 1 },
  // Memory climbs all day here, which gives the capacity forecast something to find.
  { id: 'db-01', name: 'Database server', type: 'server', vendor: 'linux', model: 'Ubuntu 24.04', location: 'Server room, rack B', parent: 'dc-sw-01', cpu: 30, swing: 25, memory: 58, leak: 0.7, latency: 6, load: 0.3, speed: GIGABIT, ports: 1 },
  { id: 'backup-01', name: 'Backup server', type: 'server', vendor: 'linux', model: 'Debian 12', location: 'Server room, rack C', parent: 'dc-sw-01', cpu: 8, swing: 6, memory: 35, latency: 5, load: 0.2, speed: GIGABIT, ports: 1 },
  { id: 'floor1-sw-01', name: 'Floor 1 switch', type: 'switch', vendor: 'cisco', model: 'Catalyst 9200', location: 'Floor 1, closet', parent: 'core-sw-01', cpu: 12, swing: 18, memory: 38, latency: 3, load: 0.34, speed: GIGABIT, ports: 4 },
  { id: 'floor1-ap-01', name: 'Floor 1 Wi-Fi', type: 'access_point', vendor: 'aruba', model: 'AP-515', location: 'Floor 1, lobby', parent: 'floor1-sw-01', cpu: 16, swing: 30, memory: 48, latency: 9, load: 0.3, speed: GIGABIT, ports: 1 },
  { id: 'floor2-sw-01', name: 'Floor 2 switch', type: 'switch', vendor: 'cisco', model: 'Catalyst 9200', location: 'Floor 2, closet', parent: 'core-sw-01', cpu: 13, swing: 17, memory: 39, latency: 3, load: 0.3, speed: GIGABIT, ports: 4 },
  { id: 'floor2-ap-01', name: 'Floor 2 Wi-Fi', type: 'access_point', vendor: 'aruba', model: 'AP-515', location: 'Floor 2, open office', parent: 'floor2-sw-01', cpu: 18, swing: 32, memory: 50, latency: 10, load: 0.34, speed: GIGABIT, ports: 1 },
];

const FAULTS = {
  outage: 'Device stops answering',
  cpu: 'Processor overload',
  traffic: 'Uplink congestion',
  latency: 'Slow responses',
};

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
/** The SNMP library takes 64-bit counters as eight raw bytes. */
const counter64 = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(Math.floor(value)));
  return bytes;
};
const seedOf = (text) => [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);

/** Smooth noise between -1 and 1 that is always the same for the same device and time. */
function wobble(seed, t) {
  const m = t / 60000;
  return (Math.sin(m / 3.1 + seed) + Math.sin(m / 7.7 + seed * 2.3) + Math.sin(m / 17.3 + seed * 0.7)) / 3;
}

/** 0 at night, 1 in the middle of the working day, Indian Standard Time. */
function workday(t) {
  const hour = ((t + 5.5 * HOUR) / HOUR) % 24;
  return 0.5 - 0.5 * Math.cos(((hour - 2) / 24) * 2 * Math.PI);
}

class Simulator {
  constructor({ basePort = 16100, startedAt = Date.now() } = {}) {
    this.basePort = basePort;
    this.startedAt = startedAt;
    this.faults = new Map();
    this.agents = new Map();
    this.nodes = new Map(FLEET.map((d) => [d.id, { ...d, seed: seedOf(d.id) }]));
  }

  devices() {
    return FLEET.map((d, i) => ({
      id: d.id, name: d.name, host: '127.0.0.1', port: this.basePort + i, type: d.type, vendor: d.vendor,
      model: d.model, location: d.location, parent_id: d.parent, community: 'public', snmp_version: '2c', simulated: true,
    }));
  }

  fault(id) {
    const fault = this.faults.get(id);
    if (fault && fault.until <= Date.now()) this.faults.delete(id);
    return this.faults.get(id) || null;
  }

  inject(id, type, seconds) {
    if (!this.nodes.has(id) || !FAULTS[type]) return null;
    const fault = { deviceId: id, type, label: FAULTS[type], until: Date.now() + seconds * 1000 };
    this.faults.set(id, fault);
    return fault;
  }

  clear(id) {
    if (id) this.faults.delete(id);
    else this.faults.clear();
  }

  activeFaults() {
    return [...this.nodes.keys()].map((id) => this.fault(id)).filter(Boolean);
  }

  /** A device is unreachable when it, or anything between it and the monitor, is out. */
  reachable(id) {
    for (let node = this.nodes.get(id); node; node = this.nodes.get(node.parent)) {
      if (this.fault(node.id)?.type === 'outage') return false;
    }
    return true;
  }

  /** What the device is doing at time t. Faults only apply to the present, never to generated history. */
  reading(id, t, { live = false } = {}) {
    const d = this.nodes.get(id);
    const fault = live ? this.fault(id)?.type : null;
    const day = workday(t);
    const leaked = d.leak ? Math.max(0, d.leak * (24 + (t - this.startedAt) / HOUR)) % 36 : 0;
    const load = fault === 'traffic' ? 0.95 + 0.02 * wobble(d.seed, t) : d.load * (0.25 + 0.75 * day) * (1 + 0.15 * wobble(d.seed + 5, t));
    return {
      cpu: clamp(fault === 'cpu' ? 96 + 2 * wobble(d.seed, t) : d.cpu + d.swing * day + 4 * wobble(d.seed, t), 1, 100),
      memory: clamp(d.memory + leaked + 5 * day * (d.leak ? 0 : 1) + 0.8 * wobble(d.seed + 9, t), 1, 99),
      latency: Math.max(1, d.latency + (fault === 'latency' ? 260 : 0) + d.latency * 0.25 * wobble(d.seed + 3, t)),
      load,
      errorsPerSecond: fault === 'traffic' ? 14 : 0,
    };
  }

  ports(id) {
    const d = this.nodes.get(id);
    return Array.from({ length: d.ports }, (_, i) => ({
      index: i + 1,
      name: d.type === 'server' || d.type === 'access_point' ? `eth${i}` : i === 0 ? 'uplink' : `port-${i}`,
      speed: d.speed,
      // Traffic on the uplink is roughly the sum of what the other ports carry.
      share: i === 0 ? 1 : 1 / (d.ports - 1),
    }));
  }

  async start() {
    this.devices().forEach((device) => this.startAgent(device));
    // Binding to a UDP port is asynchronous; wait so the first poll finds every device.
    await Promise.all([...this.agents.values()].map(({ agent }) => Promise.all(
      Object.values(agent.listener.sockets).map((socket) => new Promise((resolve) => {
        try { socket.address(); resolve(); } catch { socket.once('listening', resolve); socket.once('error', resolve); }
      })),
    )));
    logger.info(`Simulated network ready: ${this.agents.size} SNMP devices on 127.0.0.1:${this.basePort}+`);
  }

  startAgent(device) {
    const agent = snmp.createAgent({ port: device.port, address: '127.0.0.1' }, (error) => {
      if (error) logger.warn(`Simulated device ${device.id}: ${error.message}`);
    });
    agent.getAuthorizer().addCommunity('public');
    const mib = agent.getMib();
    const access = MaxAccess['read-only'];
    const scalar = (name, oid, type, value) => {
      mib.registerProvider({ name, type: MibProviderType.Scalar, oid, scalarType: type, maxAccess: access });
      mib.setScalarValue(name, value);
    };
    const table = (name, oid, columns, index) => mib.registerProvider({
      name, type: MibProviderType.Table, oid, maxAccess: MaxAccess['not-accessible'], tableIndex: index,
      tableColumns: columns.map(([number, columnName, type]) => ({ number, name: columnName, type, maxAccess: access })),
    });

    scalar('sysDescr', oids.sysDescr, ObjectType.OctetString, `${device.model} (simulated)`);
    scalar('sysUpTime', oids.sysUpTime, ObjectType.TimeTicks, 0);
    scalar('sysName', oids.sysName, ObjectType.OctetString, device.id);
    table('ifTable', oids.ifTable, [
      [1, 'ifIndex', ObjectType.Integer], [2, 'ifDescr', ObjectType.OctetString], [5, 'ifSpeed', ObjectType.Gauge],
      [7, 'ifAdminStatus', ObjectType.Integer], [8, 'ifOperStatus', ObjectType.Integer], [14, 'ifInErrors', ObjectType.Counter],
      [20, 'ifOutErrors', ObjectType.Counter],
    ], [{ columnName: 'ifIndex' }]);
    table('ifXTable', oids.ifXTable, [
      [6, 'ifHCInOctets', ObjectType.Counter64], [10, 'ifHCOutOctets', ObjectType.Counter64], [15, 'ifHighSpeed', ObjectType.Gauge],
    ], [{ foreign: 'ifTable', columnName: 'ifIndex' }]);
    const ports = this.ports(device.id).map((p) => ({ ...p, inOctets: 0, outOctets: 0, errors: 0 }));
    ports.forEach((p) => {
      mib.addTableRow('ifTable', [p.index, p.name, Math.min(p.speed, 4294967295), 1, 1, 0, 0]);
      mib.addTableRow('ifXTable', [p.index, counter64(0), counter64(0), p.speed / 1e6]);
    });
    if (device.vendor === 'cisco') {
      scalar('cpu', oids.ciscoCpu5Sec, ObjectType.Gauge, 0);
      scalar('memUsed', oids.ciscoMemoryUsed, ObjectType.Gauge, 0);
      scalar('memFree', oids.ciscoMemoryFree, ObjectType.Gauge, 0);
    } else {
      scalar('cpu', oids.hrProcessorLoad, ObjectType.Integer, 0);
      table('hrStorage', oids.hrStorage, [
        [1, 'hrStorageIndex', ObjectType.Integer], [2, 'hrStorageType', ObjectType.OID], [4, 'hrStorageAllocationUnits', ObjectType.Integer],
        [5, 'hrStorageSize', ObjectType.Integer], [6, 'hrStorageUsed', ObjectType.Integer],
      ], [{ columnName: 'hrStorageIndex' }]);
      mib.addTableRow('hrStorage', [1, oids.hrStorageRam, 4096, 4000000, 0]);
    }

    let refreshed = Date.now();
    const refresh = () => {
      const now = Date.now();
      const seconds = (now - refreshed) / 1000;
      if (seconds < 0.1) return;
      refreshed = now;
      const r = this.reading(device.id, now, { live: true });
      // The generated history covers the 24 hours before the start, so count from there.
      mib.setScalarValue('sysUpTime', Math.floor((now - this.startedAt + 24 * HOUR) / 10) % 4294967296);
      mib.setScalarValue('cpu', Math.round(r.cpu));
      if (device.vendor === 'cisco') {
        mib.setScalarValue('memUsed', Math.round(r.memory * 1e7));
        mib.setScalarValue('memFree', Math.round((100 - r.memory) * 1e7));
      } else mib.setTableSingleCell('hrStorage', 6, [1], Math.round(r.memory * 40000));
      for (const p of ports) {
        const octets = (p.speed * r.load * p.share * seconds) / 8;
        p.inOctets += octets;
        p.outOctets += octets * 0.6;
        p.errors += p.index === 1 ? r.errorsPerSecond * seconds : 0;
        mib.setTableSingleCell('ifXTable', 6, [p.index], counter64(p.inOctets));
        mib.setTableSingleCell('ifXTable', 10, [p.index], counter64(p.outOctets));
        mib.setTableSingleCell('ifTable', 14, [p.index], Math.floor(p.errors));
      }
    };

    // Stand in front of the agent to add a realistic delay, or to stay silent during an outage.
    for (const socket of Object.values(agent.listener.sockets)) {
      const handlers = socket.listeners('message');
      socket.removeAllListeners('message');
      socket.on('message', (buffer, sender) => {
        if (!this.reachable(device.id)) return;
        refresh();
        const { latency } = this.reading(device.id, Date.now(), { live: true });
        const timer = setTimeout(() => {
          if (this.agents.has(device.id)) handlers.forEach((handler) => handler(buffer, sender));
        }, latency);
        timer.unref();
      });
    }
    this.agents.set(device.id, { agent });
  }

  /** The past 24 hours, so charts and forecasts have data as soon as the demo starts. */
  history(stepMs = 300000) {
    const rows = [];
    for (let t = this.startedAt - 24 * HOUR; t < this.startedAt; t += stepMs) {
      for (const [id, d] of this.nodes) {
        const r = this.reading(id, t);
        const incoming = d.speed * r.load * (d.ports > 1 ? 2 : 1);
        const metrics = { up: 1, latency: r.latency, cpu: r.cpu, memory: r.memory, traffic_in: incoming, traffic_out: incoming * 0.6, utilization: r.load * 100, errors: 0 };
        for (const [metric, value] of Object.entries(metrics)) rows.push({ deviceId: id, metric, t, value });
      }
    }
    return rows;
  }

  stop() {
    const agents = [...this.agents.values()];
    this.agents.clear();
    agents.forEach(({ agent }) => agent.close());
  }
}

module.exports = { Simulator, FAULTS };
