/**
 * Makes the computer that runs CloudNet Monitor answer SNMP, so it can be monitored like any other device
 * without setting anything up. Listens on this machine only.
 */
const { execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const { promisify } = require('util');
const snmp = require('net-snmp');
const oids = require('./oids');
const logger = require('./logger');

const run = promisify(execFile);
const { ObjectType, MaxAccess, MibProviderType } = snmp;
const ID = 'this-computer';
const KB = 1024;

const counter64 = (value) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(value));
  return buffer;
};

// The type numbers .NET uses are the same ones SNMP uses.
const WINDOWS = `[Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | ForEach-Object {
  $s = $_.GetIPStatistics()
  [pscustomobject]@{ name = $_.Name; type = [int]$_.NetworkInterfaceType; up = $_.OperationalStatus -eq 'Up'; speed = $_.Speed
    received = $s.BytesReceived; sent = $s.BytesSent; errors = $s.IncomingPacketsWithErrors + $s.OutgoingPacketsWithErrors }
} | ConvertTo-Json -Compress`;

const readers = {
  async win32() {
    const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${WINDOWS}`;
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { timeout: 10000, windowsHide: true });
    return [JSON.parse(stdout)].flat();
  },
  async linux() {
    const lines = (await fs.readFile('/proc/net/dev', 'utf8')).trim().split('\n').slice(2);
    return Promise.all(lines.map(async (line) => {
      const [name, rest] = line.trim().split(/:\s*/);
      const n = rest.split(/\s+/);
      const info = (file) => fs.readFile(`/sys/class/net/${name}/${file}`, 'utf8').then((s) => s.trim(), () => '');
      const [speed, state] = await Promise.all([info('speed'), info('operstate')]);
      return { name, type: name === 'lo' ? 24 : 6, up: state !== 'down', speed: Math.max(0, Number(speed) || 0) * 1e6, received: n[0], sent: n[8], errors: Number(n[2]) + Number(n[10]) };
    }));
  },
  async darwin() {
    const { stdout } = await run('netstat', ['-ibn'], { timeout: 10000 });
    return stdout.trim().split('\n').slice(1).filter((line) => line.includes('<Link#')).map((line) => {
      const n = line.trim().split(/\s+/);
      const c = n.slice(-8); // The address column can be missing, so count from the end.
      return { name: n[0].replace('*', ''), type: n[0].startsWith('lo') ? 24 : 6, up: !n[0].endsWith('*'), speed: 0, received: c[3], sent: c[6], errors: Number(c[2]) + Number(c[5]) };
    });
  },
};

class Computer {
  constructor({ port }) {
    this.port = port;
    this.before = null;
    this.rows = new Set();
  }

  device() {
    return {
      id: ID, name: 'This computer', host: '127.0.0.1', port: this.port, type: 'server', vendor: 'generic',
      model: `${os.type() === 'Windows_NT' ? 'Windows' : os.type() === 'Darwin' ? 'macOS' : os.type()} ${os.release()}`, location: 'Real readings, not simulated', community: 'public', snmp_version: '2c', parent_id: null, simulated: false, enabled: true,
    };
  }

  async start() {
    this.agent = snmp.createAgent({ port: this.port, address: '127.0.0.1' }, (error) => { if (error) logger.warn(`This computer: ${error.message}`); });
    this.agent.getAuthorizer().addCommunity('public');
    this.mib = this.agent.getMib();
    const access = MaxAccess['read-only'];
    const scalar = (name, oid, type, value) => {
      this.mib.registerProvider({ name, type: MibProviderType.Scalar, oid, scalarType: type, maxAccess: access });
      this.mib.setScalarValue(name, value);
    };
    const table = (name, oid, columns, index) => this.mib.registerProvider({
      name, type: MibProviderType.Table, oid, maxAccess: MaxAccess['not-accessible'], tableIndex: index,
      tableColumns: columns.map(([number, columnName, type]) => ({ number, name: columnName, type, maxAccess: access })),
    });
    scalar('sysDescr', oids.sysDescr, ObjectType.OctetString, `${os.version()} ${os.release()}, ${os.cpus()[0]?.model.trim() || os.arch()}`);
    scalar('sysUpTime', oids.sysUpTime, ObjectType.TimeTicks, 0);
    scalar('cpu', oids.hrProcessorLoad, ObjectType.Integer, 0);
    table('hrStorage', oids.hrStorage, [
      [1, 'hrStorageIndex', ObjectType.Integer], [2, 'hrStorageType', ObjectType.OID], [3, 'hrStorageDescr', ObjectType.OctetString],
      [4, 'hrStorageAllocationUnits', ObjectType.Integer], [5, 'hrStorageSize', ObjectType.Integer], [6, 'hrStorageUsed', ObjectType.Integer],
    ], [{ columnName: 'hrStorageIndex' }]);
    this.mib.addTableRow('hrStorage', [1, oids.hrStorageRam, 'Physical memory', KB, Math.round(os.totalmem() / KB), 0]);
    table('ifTable', oids.ifTable, [
      [1, 'ifIndex', ObjectType.Integer], [2, 'ifDescr', ObjectType.OctetString], [3, 'ifType', ObjectType.Integer], [7, 'ifAdminStatus', ObjectType.Integer],
      [8, 'ifOperStatus', ObjectType.Integer], [14, 'ifInErrors', ObjectType.Counter],
    ], [{ columnName: 'ifIndex' }]);
    table('ifXTable', oids.ifXTable, [
      [6, 'ifHCInOctets', ObjectType.Counter64], [10, 'ifHCOutOctets', ObjectType.Counter64], [15, 'ifHighSpeed', ObjectType.Gauge],
    ], [{ foreign: 'ifTable', columnName: 'ifIndex' }]);
    this.indexes = new Map();
    this.cpu(); // The first call only sets the starting point.
    await this.refresh();
  }

  /** Processor load since the last call, as a percentage. */
  cpu() {
    const now = os.cpus().reduce((sum, { times }) => {
      const total = Object.values(times).reduce((a, b) => a + b, 0);
      return { total: sum.total + total, idle: sum.idle + times.idle };
    }, { total: 0, idle: 0 });
    const { before } = this;
    this.before = now;
    const total = before ? now.total - before.total : 0;
    return total > 0 ? Math.round(100 * (1 - (now.idle - before.idle) / total)) : 0;
  }

  async memoryInUse() {
    if (process.platform === 'linux') {
      const available = /MemAvailable:\s+(\d+)/.exec(await fs.readFile('/proc/meminfo', 'utf8').catch(() => ''))?.[1];
      if (available) return os.totalmem() / KB - Number(available);
    }
    return (os.totalmem() - os.freemem()) / KB;
  }

  /** Takes fresh readings. Called right before each poll, so the counters are never older than the poll. */
  async refresh() {
    const [interfaces, memory] = await Promise.all([
      (readers[process.platform] || (async () => []))().catch((error) => { logger.warn(`Cannot read this computer's network counters: ${error.message}`); return null; }),
      this.memoryInUse(),
    ]);
    this.mib.setScalarValue('sysUpTime', Math.round(os.uptime() * 100) % 4294967296);
    this.mib.setScalarValue('cpu', this.cpu());
    this.mib.setTableSingleCell('hrStorage', 6, [1], Math.round(memory));
    if (!interfaces) return;
    const seen = new Set();
    for (const i of interfaces) {
      if (!this.indexes.has(i.name)) this.indexes.set(i.name, this.indexes.size + 1);
      const index = this.indexes.get(i.name);
      seen.add(index);
      const speed = i.speed > 0 ? Math.round(i.speed / 1e6) : 0;
      const state = i.up ? 1 : 2;
      if (!this.rows.has(index)) {
        this.mib.addTableRow('ifTable', [index, i.name, i.type, 1, state, 0]);
        this.mib.addTableRow('ifXTable', [index, counter64(0), counter64(0), 0]);
        this.rows.add(index);
      }
      this.mib.setTableSingleCell('ifTable', 8, [index], state);
      this.mib.setTableSingleCell('ifTable', 14, [index], Number(i.errors) % 4294967296);
      this.mib.setTableSingleCell('ifXTable', 6, [index], counter64(i.received));
      this.mib.setTableSingleCell('ifXTable', 10, [index], counter64(i.sent));
      this.mib.setTableSingleCell('ifXTable', 15, [index], speed);
    }
    for (const index of this.rows) {
      if (seen.has(index)) continue;
      this.mib.deleteTableRow('ifTable', [index]);
      this.mib.deleteTableRow('ifXTable', [index]);
      this.rows.delete(index);
    }
  }

  stop() {
    this.agent?.close();
  }
}

module.exports = { Computer, COMPUTER_ID: ID };
