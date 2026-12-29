const RANGES = {
  '1h': { ms: 3600000, bucketSeconds: 30 },
  '6h': { ms: 6 * 3600000, bucketSeconds: 300 },
  '24h': { ms: 24 * 3600000, bucketSeconds: 600 },
  '7d': { ms: 7 * 24 * 3600000, bucketSeconds: 3600 },
};
const DEVICE_COLUMNS = ['id', 'name', 'host', 'port', 'type', 'vendor', 'model', 'location', 'community', 'snmp_version', 'parent_id', 'simulated', 'enabled'];
const iso = (t) => new Date(t).toISOString();

/** All SQL about devices and samples. Every value is passed as a parameter, never joined into the query. */
class Store {
  constructor(db) {
    this.db = db;
  }

  devices() {
    return this.db.query('SELECT * FROM devices ORDER BY name');
  }

  async device(id) {
    return (await this.db.query('SELECT * FROM devices WHERE id = $1', [id]))[0] || null;
  }

  async saveDevice(device) {
    const columns = DEVICE_COLUMNS.filter((c) => device[c] !== undefined);
    const updates = columns.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`);
    const rows = await this.db.query(
      `INSERT INTO devices (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})
       ON CONFLICT (id) DO UPDATE SET ${updates.join(', ')} RETURNING *`,
      columns.map((c) => device[c]),
    );
    return rows[0];
  }

  deleteDevice(id) {
    return this.db.query('DELETE FROM devices WHERE id = $1', [id]);
  }

  /** rows: [{ deviceId, metric, t, value }]. Devices deleted during a poll are skipped. */
  async addSamples(rows, { rolledUp = false } = {}) {
    for (let i = 0; i < rows.length; i += 5000) {
      const part = rows.slice(i, i + 5000);
      await this.db.query(
        `INSERT INTO samples (device_id, metric, ts, value, rolled_up)
         SELECT s.d, s.m, s.t::timestamptz, s.v, $5::boolean
         FROM unnest($1::text[], $2::text[], $3::text[], $4::float8[]) AS s(d, m, t, v)
         JOIN devices ON devices.id = s.d`,
        [part.map((r) => r.deviceId), part.map((r) => r.metric), part.map((r) => iso(r.t)), part.map((r) => r.value), rolledUp],
      );
    }
  }

  /** Averages per time bucket: [{ deviceId, t, value }]. */
  async series({ deviceIds, metric, range, now = Date.now() }) {
    const { ms, bucketSeconds } = RANGES[range];
    const rows = await this.db.query(
      `SELECT device_id, (floor(extract(epoch FROM ts) / $4::int) * $4::int)::float8 AS bucket, avg(value)::float8 AS value
       FROM samples WHERE device_id = ANY($1::text[]) AND metric = $2 AND ts >= $3::timestamptz
       GROUP BY device_id, bucket ORDER BY bucket`,
      [deviceIds, metric, iso(now - ms), bucketSeconds],
    );
    return rows.map((r) => ({ deviceId: r.device_id, t: r.bucket * 1000, value: r.value }));
  }

  /** Network-wide total per bucket. Averages each device first, so uneven polling does not skew the sum. */
  async total({ metric, range, now = Date.now() }) {
    const { ms, bucketSeconds } = RANGES[range];
    const rows = await this.db.query(
      `SELECT bucket, sum(value)::float8 AS value FROM (
         SELECT device_id, (floor(extract(epoch FROM ts) / $3::int) * $3::int)::float8 AS bucket, avg(value) AS value
         FROM samples WHERE metric = $1 AND ts >= $2::timestamptz GROUP BY device_id, bucket
       ) AS per_device GROUP BY bucket ORDER BY bucket`,
      [metric, iso(now - ms), bucketSeconds],
    );
    return rows.map((r) => ({ t: r.bucket * 1000, value: r.value }));
  }

  /** Per device over a period. Works on five-minute buckets, because old samples are already averaged. */
  report({ range, now = Date.now() }) {
    return this.db.query(
      `SELECT d.id, d.name, d.type, d.location,
              (avg(b.value) FILTER (WHERE b.metric = 'up') * 100)::float8 AS availability,
              avg(b.value) FILTER (WHERE b.metric = 'latency')::float8 AS latency,
              avg(b.value) FILTER (WHERE b.metric = 'cpu')::float8 AS cpu,
              max(b.value) FILTER (WHERE b.metric = 'cpu')::float8 AS cpu_peak,
              avg(b.value) FILTER (WHERE b.metric = 'memory')::float8 AS memory,
              max(b.value) FILTER (WHERE b.metric = 'utilization')::float8 AS utilization_peak
       FROM devices d LEFT JOIN (
         SELECT device_id, metric, floor(extract(epoch FROM ts) / 300) AS bucket, avg(value) AS value
         FROM samples WHERE ts >= $1::timestamptz GROUP BY device_id, metric, bucket
       ) AS b ON b.device_id = d.id
       GROUP BY d.id ORDER BY d.name`,
      [iso(now - RANGES[range].ms)],
    );
  }

  /** Replaces samples older than two hours with five-minute averages and drops those older than eight days. */
  async compact(now = Date.now()) {
    await this.db.query(
      `WITH old AS (
         DELETE FROM samples WHERE NOT rolled_up AND ts < to_timestamp(floor(extract(epoch FROM $1::timestamptz) / 300) * 300)
         RETURNING device_id, metric, ts, value
       )
       INSERT INTO samples (device_id, metric, ts, value, rolled_up)
       SELECT device_id, metric, to_timestamp(floor(extract(epoch FROM ts) / 300) * 300), avg(value), true
       FROM old GROUP BY 1, 2, 3`,
      [iso(now - 2 * 3600000)],
    );
    await this.db.query('DELETE FROM samples WHERE ts < $1::timestamptz', [iso(now - 8 * 24 * 3600000)]);
    await this.db.query("DELETE FROM alerts WHERE status = 'resolved' AND resolved_at < $1::timestamptz", [iso(now - 30 * 24 * 3600000)]);
  }
}

module.exports = { Store, RANGES };
