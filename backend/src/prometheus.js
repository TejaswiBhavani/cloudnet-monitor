const crypto = require('crypto');
const { METRICS } = require('./metrics');

const escape = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

/** The latest readings in the Prometheus text format. */
function render(devices, monitor) {
  const lines = [];
  for (const [metric, { help }] of Object.entries(METRICS)) {
    lines.push(`# HELP cloudnet_${metric} ${help}`, `# TYPE cloudnet_${metric} gauge`);
    for (const device of devices) {
      const value = monitor.view(device.id).metrics[metric];
      if (value !== null && value !== undefined) lines.push(`cloudnet_${metric}{device="${escape(device.id)}",type="${escape(device.type)}"} ${value}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function prometheus({ store, monitor, token }) {
  const digest = (value) => crypto.createHash('sha256').update(value).digest();
  return async (req, res, next) => {
    try {
      if (!token) return res.status(404).json({ error: 'Set PROMETHEUS_TOKEN to turn this on' });
      if (!crypto.timingSafeEqual(digest(req.get('authorization') || ''), digest(`Bearer ${token}`))) return res.status(401).json({ error: 'Wrong token' });
      return res.type('text/plain; version=0.0.4').send(render(await store.devices(), monitor));
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { prometheus, render };
