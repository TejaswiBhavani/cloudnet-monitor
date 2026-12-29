const crypto = require('crypto');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const flag = (value, fallback) => (value === undefined || value === '' ? fallback : value === 'true');
const number = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

function databaseUrl(env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (!env.POSTGRES_HOST) return null;
  const user = encodeURIComponent(env.POSTGRES_USER || 'postgres');
  const password = encodeURIComponent(env.POSTGRES_PASSWORD || '');
  return `postgres://${user}:${password}@${env.POSTGRES_HOST}:${env.POSTGRES_PORT || 5432}/${env.POSTGRES_DB || 'cloudnet_monitor'}`;
}

function loadConfig(env = process.env) {
  return {
    port: number(env.PORT, 3001),
    logLevel: env.LOG_LEVEL || 'info',
    databaseUrl: databaseUrl(env),
    databaseSsl: flag(env.DATABASE_SSL, false),
    // Folder for the embedded database. Empty means "keep it in memory".
    embeddedDataDir: env.EMBEDDED_DB_DIR || null,
    // Without a secret, sign-ins simply end when the server restarts.
    jwtSecret: env.JWT_SECRET || crypto.randomBytes(48).toString('hex'),
    adminPassword: env.ADMIN_PASSWORD || null,
    demoMode: flag(env.DEMO_MODE, true),
    simulatorPort: number(env.SIMULATOR_PORT, 16100),
    pollIntervalMs: number(env.POLL_INTERVAL_SECONDS, 15) * 1000,
    maxConcurrentPolls: number(env.MAX_CONCURRENT_POLLS, 10),
    snmpTimeoutMs: number(env.SNMP_TIMEOUT_MS, 1500),
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    alertWebhookUrl: env.ALERT_WEBHOOK_URL || null,
    prometheusToken: env.PROMETHEUS_TOKEN || null,
    frontendDir: path.join(__dirname, '..', '..', 'frontend', 'dist'),
  };
}

module.exports = { loadConfig };
