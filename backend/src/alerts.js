const { Baseline, rootCause } = require('./analytics');
const { METRICS } = require('./metrics');
const logger = require('./logger');

const DEFAULT_RULES = [
  ['High CPU', 'cpu', '>', 90, 30, 'critical', null],
  ['Memory almost full', 'memory', '>', 85, 60, 'warning', null],
  ['Link congested', 'utilization', '>', 85, 30, 'warning', null],
  ['Slow responses', 'latency', '>', 200, 30, 'warning', null],
  ['Interface errors', 'errors', '>', 5, 30, 'warning', null],
];
const SELECT_ALERTS = `
  SELECT a.*, d.name AS device_name, c.name AS cause_name
  FROM alerts a JOIN devices d ON d.id = a.device_id LEFT JOIN devices c ON c.id = a.cause_device_id`;

const round = (value) => Math.round(value * 10) / 10;

/** Turns the result of each polling round into alerts, and closes them again by itself. */
class AlertEngine {
  constructor(db, { webhookUrl = null, onChange = () => {} } = {}) {
    Object.assign(this, { db, webhookUrl, onChange });
    this.open = new Map(); // key -> alert row
    this.pending = new Map(); // key -> time the rule was first broken
    this.baselines = new Map(); // "device|metric" -> Baseline
  }

  async initialize() {
    const [{ count }] = await this.db.query('SELECT count(*)::int AS count FROM alert_rules');
    if (!count) {
      for (const rule of DEFAULT_RULES) {
        await this.db.query('INSERT INTO alert_rules (name, metric, operator, threshold, for_seconds, severity, device_type) VALUES ($1, $2, $3, $4, $5, $6, $7)', rule);
      }
    }
    for (const alert of await this.db.query(`${SELECT_ALERTS} WHERE a.status <> 'resolved'`)) this.open.set(alert.key, alert);
  }

  rules() {
    return this.db.query('SELECT * FROM alert_rules ORDER BY id');
  }

  /** Feeds past readings to the detector so it knows what is normal from the start. */
  learn(rows) {
    for (const { deviceId, metric, value } of rows) this.baseline(deviceId, metric)?.add(value);
  }

  baseline(deviceId, metric) {
    const floor = METRICS[metric]?.anomalyFloor;
    if (!floor) return null;
    const key = `${deviceId}|${metric}`;
    if (!this.baselines.has(key)) this.baselines.set(key, new Baseline({ floor }));
    return this.baselines.get(key);
  }

  /** states: Map of device id to { status, metrics }. */
  async evaluate(devices, states, now = Date.now()) {
    const rules = (await this.rules()).filter((r) => r.enabled);
    const parents = new Map(devices.map((d) => [d.id, d.parent_id]));
    const isDown = (id) => states.get(id)?.status === 'down';
    const firing = new Map();

    for (const device of devices) {
      const state = states.get(device.id);
      if (!state || state.status === 'unknown') {
        // Not polled yet: leave its alerts as they are.
        for (const [key, alert] of this.open) if (alert.device_id === device.id) firing.set(key, null);
        continue;
      }
      if (state.status === 'down') {
        const cause = rootCause(device.id, parents, isDown);
        firing.set(`${device.id}|up`, {
          device, kind: 'availability', metric: 'up', value: 0, cause,
          severity: cause ? 'info' : 'critical',
          message: cause ? `Cannot be reached because ${devices.find((d) => d.id === cause).name} is down` : 'Stopped answering',
        });
        continue;
      }
      const covered = new Set();
      for (const rule of rules) {
        const value = state.metrics[rule.metric];
        if (value === undefined || value === null || (rule.device_type && rule.device_type !== device.type)) continue;
        const key = `${device.id}|rule|${rule.id}`;
        const broken = rule.operator === '>' ? value > rule.threshold : value < rule.threshold;
        if (!broken) {
          this.pending.delete(key);
          continue;
        }
        covered.add(rule.metric);
        if (!this.pending.has(key)) this.pending.set(key, now);
        if (!this.open.has(key) && now - this.pending.get(key) < rule.for_seconds * 1000) continue;
        const { label, unit } = METRICS[rule.metric];
        firing.set(key, {
          device, kind: 'threshold', metric: rule.metric, value, severity: rule.severity,
          message: `${rule.name}: ${label} is ${round(value)}${unit} (limit ${rule.threshold}${unit})`,
        });
      }
      for (const [metric, value] of Object.entries(state.metrics)) {
        const baseline = value === null ? null : this.baseline(device.id, metric);
        if (!baseline) continue;
        const expected = baseline.mean;
        if (!baseline.add(value).anomalous || covered.has(metric)) continue;
        const { label, unit } = METRICS[metric];
        firing.set(`${device.id}|anomaly|${metric}`, {
          device, kind: 'anomaly', metric, value, severity: 'warning',
          message: `Unusual ${label.toLowerCase()}: ${round(value)}${unit}, normally about ${round(expected)}${unit}`,
        });
      }
    }

    let changed = 0;
    for (const [key, details] of firing) {
      if (details && !this.open.has(key)) {
        await this.raise(key, details, now);
        changed += 1;
      } else if (details && this.open.get(key).cause_device_id !== (details.cause || null)) {
        // The reason changed, for example the switch above came back but this device did not.
        await this.update(key, details);
        if (!details.cause) this.notify('opened', details.device, this.open.get(key));
        changed += 1;
      }
    }
    for (const key of [...this.open.keys()]) {
      if (!firing.has(key)) {
        await this.resolve(key, now);
        changed += 1;
      }
    }
    if (changed) this.onChange();
    return changed;
  }

  async raise(key, { device, kind, metric, severity, message, value, cause = null }, now) {
    const [row] = await this.db.query(
      `INSERT INTO alerts (key, device_id, kind, metric, severity, message, value, cause_device_id, opened_at)
       SELECT $1, d.id, $3, $4, $5, $6, $7::float8, $8, $9::timestamptz FROM devices d WHERE d.id = $2 RETURNING *`,
      [key, device.id, kind, metric, severity, message, value, cause, new Date(now).toISOString()],
    );
    if (!row) return; // The device was deleted during this round.
    this.open.set(key, row);
    logger.info(`Alert opened: ${device.name}: ${message}`);
    if (!cause) this.notify('opened', device, row);
  }

  async update(key, { severity, message, cause = null }) {
    const [row] = await this.db.query(
      'UPDATE alerts SET severity = $2, message = $3, cause_device_id = $4 WHERE id = $1 RETURNING *',
      [this.open.get(key).id, severity, message, cause],
    );
    if (row) this.open.set(key, row);
  }

  async resolve(key, now) {
    const alert = this.open.get(key);
    this.open.delete(key);
    this.pending.delete(key);
    await this.db.query("UPDATE alerts SET status = 'resolved', resolved_at = $2::timestamptz WHERE id = $1", [alert.id, new Date(now).toISOString()]);
    logger.info(`Alert resolved: ${alert.device_id}: ${alert.message}`);
    if (!alert.cause_device_id) this.notify('resolved', { id: alert.device_id }, alert);
  }

  /** Forgets a deleted device. The database removes its alerts by itself. */
  forget(deviceId) {
    for (const map of [this.open, this.pending, this.baselines]) {
      for (const key of [...map.keys()]) if (key.startsWith(`${deviceId}|`)) map.delete(key);
    }
  }

  async acknowledge(id, username) {
    const [row] = await this.db.query(
      "UPDATE alerts SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now() WHERE id = $1 AND status = 'active' RETURNING *",
      [id, username],
    );
    if (row) {
      this.open.set(row.key, row);
      this.onChange();
    }
    return row || null;
  }

  list({ status = 'open', deviceId = null, limit = 100 } = {}) {
    const where = { open: "a.status <> 'resolved'", resolved: "a.status = 'resolved'", all: 'true' }[status];
    return this.db.query(
      `${SELECT_ALERTS} WHERE ${where} AND ($1::text IS NULL OR a.device_id = $1)
       ORDER BY (a.status = 'resolved'), (a.cause_device_id IS NOT NULL), a.opened_at DESC, a.id DESC LIMIT $2::int`,
      [deviceId, limit],
    );
  }

  notify(event, device, alert) {
    if (!this.webhookUrl) return;
    const text = `[${alert.severity}] ${event}: ${device.name || device.id}: ${alert.message}`;
    fetch(this.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Slack reads "text" and Discord reads "content".
      body: JSON.stringify({ text, content: text, event, alert }),
      signal: AbortSignal.timeout(10000),
    }).catch((error) => logger.warn(`Alert webhook failed: ${error.message}`));
  }
}

module.exports = { AlertEngine };
