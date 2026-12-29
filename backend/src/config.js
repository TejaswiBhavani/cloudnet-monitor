const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const flag = (value, fallback) => (value === undefined || value === '' ? fallback : value === 'true');
const number = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

function dataDir(value, production) {
  if (value === 'memory' || (!value && production)) return null;
  return path.resolve(__dirname, '..', value || 'data');
}

function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  return {
    port: number(env.PORT, 3001),
    logLevel: env.LOG_LEVEL || 'info',
    databaseUrl: env.DATABASE_URL || null,
    databaseSsl: flag(env.DATABASE_SSL, false),
    // Folder for the embedded database. null means "keep it in memory", the default on hosted servers.
    embeddedDataDir: dataDir(env.EMBEDDED_DB_DIR, production),
    // Without a secret here, one is created and kept in the database.
    jwtSecret: env.JWT_SECRET || null,
    // On your own computer, the first person to open the app creates the administrator account.
    // On a hosted server that could be anyone, so it needs ADMIN_PASSWORD instead.
    allowSetup: !production,
    monitorThisComputer: flag(env.MONITOR_THIS_COMPUTER, !production),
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
