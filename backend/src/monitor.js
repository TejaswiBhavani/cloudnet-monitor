const { collect, responseTime } = require('./snmp');
const { counterRate } = require('./analytics');
const logger = require('./logger');

const FAILURES_BEFORE_DOWN = 2;
const RECHECK_MS = 3000;
// Response times above this are measured again, see confirmSlow().
const SLOW_MS = 20;
const CONFIRM_AT_ONCE = 3;

/** Polls every device in rounds, stores the readings and hands the result to the alert engine. */
class Monitor {
  constructor({ store, alerts, config, onRound = () => {}, poll = collect, time = responseTime }) {
    Object.assign(this, { store, alerts, config, onRound, poll, time });
    this.states = new Map();
    this.timer = null;
    this.running = null;
    this.lastRound = null;
  }

  start() {
    const loop = async () => {
      const started = Date.now();
      await this.round().catch((error) => logger.error(error));
      // After a missed poll, look again soon: either it was a lost packet or people should know quickly.
      const unsure = [...this.states.values()].some((s) => s.failures > 0 && s.failures < FAILURES_BEFORE_DOWN);
      const wait = unsure ? Math.min(RECHECK_MS, this.config.pollIntervalMs) : this.config.pollIntervalMs - (Date.now() - started);
      if (this.timer) this.timer = setTimeout(loop, Math.max(1000, wait));
    };
    this.timer = setTimeout(loop, 0);
    this.cleaner = setInterval(() => this.store.compact().catch((error) => logger.error(error)), 10 * 60000);
  }

  async stop() {
    clearTimeout(this.timer);
    clearInterval(this.cleaner);
    this.timer = null;
    await this.running?.catch(() => {});
  }

  /** Runs one round. If one is already running, waits for that one instead. */
  round() {
    this.running ??= this.runRound().finally(() => { this.running = null; });
    return this.running;
  }

  async runRound() {
    const devices = (await this.store.devices()).filter((d) => d.enabled);
    const active = new Set(devices.map((d) => d.id));
    for (const id of this.states.keys()) if (!active.has(id)) this.states.delete(id);

    const samples = [];
    await this.forEach(devices, async (device) => samples.push(...(await this.pollDevice(device))));
    await this.confirmSlow(devices, samples);

    await this.store.addSamples(samples);
    await this.alerts.evaluate(devices, this.states);
    this.lastRound = Date.now();
    this.onRound();
  }

  /** Runs the work for every device, a limited number at a time. */
  async forEach(devices, work, atOnce = this.config.maxConcurrentPolls) {
    const queue = [...devices];
    const worker = async () => {
      for (let device = queue.shift(); device; device = queue.shift()) await work(device);
    };
    await Promise.all(Array.from({ length: atOnce }, worker));
  }

  /**
   * Reading many devices at once can stall this process on a small or busy computer, and the wait then looks like
   * a slow device. So once the reading is done, slow answers are measured again and the fastest time counts.
   * Only a few at a time, or this would cause the same stall, and never for more than a third of the interval.
   */
  async confirmSlow(devices, samples) {
    const slow = samples.filter((s) => s.metric === 'latency' && s.value > SLOW_MS);
    const byId = new Map(devices.map((d) => [d.id, d]));
    const deadline = Date.now() + this.config.pollIntervalMs / 3;
    await this.forEach(slow, async (sample) => {
      if (Date.now() > deadline) return;
      const again = await this.time(byId.get(sample.deviceId), { timeoutMs: this.config.snmpTimeoutMs }, { enough: SLOW_MS }).catch(() => Infinity);
      sample.value = Math.min(sample.value, again);
      this.states.get(sample.deviceId).metrics.latency = sample.value;
    }, CONFIRM_AT_ONCE);
  }

  async pollDevice(device) {
    const previous = this.states.get(device.id);
    const t = Date.now();
    try {
      const reading = await this.poll(device, { timeoutMs: this.config.snmpTimeoutMs });
      const interfaces = this.withRates(reading, previous);
      // Traffic on a VLAN or a bundle also passes a physical port. Count it there, once.
      const physical = interfaces.filter((i) => i.kind === 'physical');
      const counted = physical.length ? physical : interfaces;
      const links = physical.length ? interfaces.filter((i) => i.kind !== 'virtual') : interfaces;
      const known = (key, list = counted) => list.map((i) => i[key]).filter((v) => v !== null);
      const sum = (values) => (values.length ? values.reduce((a, b) => a + b, 0) : null);
      const metrics = {
        up: 1,
        latency: reading.latency,
        cpu: reading.cpu,
        memory: reading.memory,
        utilization: known('utilization', links).length ? Math.max(...known('utilization', links)) : null,
        traffic_in: sum(known('inBps')),
        traffic_out: sum(known('outBps')),
        errors: sum(known('errorRate')),
      };
      this.states.set(device.id, {
        status: 'up', failures: 0, metrics, interfaces, lastPoll: t, lastSeen: t, error: null,
        uptime: reading.uptime, description: reading.description,
      });
      return Object.entries(metrics).filter(([, v]) => v !== null).map(([metric, value]) => ({ deviceId: device.id, metric, t, value }));
    } catch (error) {
      const failures = (previous?.failures || 0) + 1;
      const down = failures >= FAILURES_BEFORE_DOWN;
      this.states.set(device.id, {
        ...(previous || { interfaces: [], lastSeen: null, uptime: null, description: '' }),
        status: down ? 'down' : previous?.status || 'unknown',
        // Keep the last readings after a single missed poll; clear them once the device is down.
        metrics: down ? { up: 0 } : previous?.metrics || {},
        failures, lastPoll: t, error: error.message,
      });
      return [{ deviceId: device.id, metric: 'up', t, value: 0 }];
    }
  }

  withRates(reading, previous) {
    // Counters start again from zero after a restart, so the old ones are useless then.
    const restarted = previous?.uptime != null && reading.uptime !== null && reading.uptime < previous.uptime;
    const before = new Map(restarted ? [] : (previous?.interfaces || []).map((i) => [i.index, i]));
    return reading.interfaces.map((current) => {
      const old = before.get(current.index);
      const seconds = old ? (current.at - old.at) / 1000 : 0;
      const rate = (key, bits) => (old ? counterRate(old[key], current[key], seconds, bits) : null);
      const inRate = rate('inOctets', current.bits);
      const outRate = rate('outOctets', current.bits);
      const inBps = inRate === null ? null : inRate * 8;
      const outBps = outRate === null ? null : outRate * 8;
      const busiest = Math.max(inBps ?? 0, outBps ?? 0);
      return {
        ...current, inBps, outBps, errorRate: rate('errors', 64),
        utilization: inBps === null || !current.speed ? null : Math.min(100, (busiest / current.speed) * 100),
      };
    });
  }

  /** The state of one device in a form that can be sent as JSON. */
  view(id) {
    const state = this.states.get(id);
    if (!state) return { status: 'unknown', metrics: {}, interfaces: [], lastPoll: null, lastSeen: null, uptime: null, error: null, description: '' };
    return {
      status: state.status, metrics: state.metrics, lastPoll: state.lastPoll, lastSeen: state.lastSeen,
      uptime: state.uptime, error: state.error, description: state.description,
      interfaces: state.interfaces.map(({ index, name, kind, speed, up, adminUp, inBps, outBps, utilization, errorRate }) => (
        { index, name, kind, speed, up, adminUp, inBps, outBps, utilization, errorRate })),
    };
  }
}

module.exports = { Monitor };
