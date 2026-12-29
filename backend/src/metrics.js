/** Everything the platform measures. The dashboard, rules and Prometheus output all read this list. */
const METRICS = {
  up: { label: 'Reachable', unit: '', help: '1 when the device answered the last poll' },
  latency: { label: 'Response time', unit: 'ms', help: 'Time the device took to answer SNMP', anomalyFloor: 15 },
  cpu: { label: 'CPU', unit: '%', help: 'Processor load', anomalyFloor: 5, limit: 90 },
  memory: { label: 'Memory', unit: '%', help: 'Memory in use', limit: 90 },
  utilization: { label: 'Link use', unit: '%', help: 'Busiest interface, as a share of its speed', anomalyFloor: 7, limit: 85 },
  traffic_in: { label: 'Traffic in', unit: 'bps', help: 'Total bits received per second' },
  traffic_out: { label: 'Traffic out', unit: 'bps', help: 'Total bits sent per second' },
  errors: { label: 'Interface errors', unit: '/s', help: 'Interface errors per second' },
};

module.exports = { METRICS };
