/**
 * One small interface over two databases: a PostgreSQL server when a URL is set,
 * or PGlite (PostgreSQL compiled to WebAssembly) inside this process when it is not.
 * Both run the same SQL.
 */
const fs = require('fs');
const path = require('path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 161,
  type TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT 'generic',
  model TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  community TEXT NOT NULL DEFAULT 'public',
  snmp_version TEXT NOT NULL DEFAULT '2c',
  parent_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  simulated BOOLEAN NOT NULL DEFAULT false,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS samples (
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  rolled_up BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS samples_lookup ON samples (device_id, metric, ts);
CREATE INDEX IF NOT EXISTS samples_time ON samples (ts);
CREATE TABLE IF NOT EXISTS alert_rules (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  metric TEXT NOT NULL,
  operator TEXT NOT NULL CHECK (operator IN ('>', '<')),
  threshold DOUBLE PRECISION NOT NULL,
  for_seconds INTEGER NOT NULL DEFAULT 0,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  device_type TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS alerts (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('availability', 'threshold', 'anomaly')),
  metric TEXT NOT NULL,
  severity TEXT NOT NULL,
  message TEXT NOT NULL,
  value DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'resolved')),
  cause_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  acknowledged_by TEXT,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open_per_key ON alerts (key) WHERE status <> 'resolved';
CREATE INDEX IF NOT EXISTS alerts_opened ON alerts (opened_at DESC);
`;

async function openPostgres(url, ssl) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 10000,
    ssl: ssl ? { rejectUnauthorized: false } : undefined,
  });
  // An idle connection dropping must not crash the process; the pool reconnects.
  pool.on('error', (error) => require('./logger').warn(`PostgreSQL connection lost: ${error.message}`));
  return {
    kind: 'postgresql',
    query: async (sql, params = []) => (await pool.query(sql, params)).rows,
    exec: (sql) => pool.query(sql),
    close: () => pool.end(),
  };
}

// Made by build-snapshot.js. Optional: without it, the database is created from nothing, which only takes more memory.
const SNAPSHOT = path.join(__dirname, '..', 'empty-database.tgz');
// PostgreSQL reserves memory for a busy server by default. One app with a few users needs far less.
const SMALL = ['shared_buffers=16MB', 'wal_buffers=1MB', 'maintenance_work_mem=8MB', 'max_wal_size=32MB', 'min_wal_size=32MB'];

async function openEmbedded(dataDir) {
  const { PGlite } = require('@electric-sql/pglite');
  const isNew = !dataDir || !fs.existsSync(path.join(dataDir, 'PG_VERSION'));
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const pg = await PGlite.create({
    dataDir: dataDir || undefined,
    startParams: [...PGlite.defaultStartParams, ...SMALL.flatMap((setting) => ['-c', setting])],
    loadDataDir: isNew && fs.existsSync(SNAPSHOT) ? new Blob([fs.readFileSync(SNAPSHOT)]) : undefined,
  });
  return {
    kind: dataDir ? 'embedded' : 'embedded (in memory)',
    query: async (sql, params = []) => (await pg.query(sql, params)).rows,
    exec: (sql) => pg.exec(sql),
    close: () => pg.close(),
  };
}

async function openDatabase({ databaseUrl, databaseSsl, embeddedDataDir }) {
  const db = databaseUrl ? await openPostgres(databaseUrl, databaseSsl) : await openEmbedded(embeddedDataDir);
  await db.exec(SCHEMA);
  return db;
}

module.exports = { openDatabase, SNAPSHOT };
