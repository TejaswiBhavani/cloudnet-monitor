export type Severity = 'info' | 'warning' | 'critical';
export type Role = 'viewer' | 'operator' | 'admin';
export type DeviceStatus = 'up' | 'down' | 'unknown' | 'paused';
export type Range = '1h' | '6h' | '24h' | '7d';
export type MetricName = 'up' | 'latency' | 'cpu' | 'memory' | 'utilization' | 'traffic_in' | 'traffic_out' | 'errors';
export type Metrics = Partial<Record<MetricName, number | null>>;

export interface User { id: number; username: string; role: Role; demo: boolean }
export interface Fault { deviceId: string; type: string; label: string; until: number }
export interface Forecast { deviceId: string; deviceName: string; metric: MetricName; current: number; perHour: number; hoursToLimit: number; limit: number }
export interface NetworkInterface {
  index: number; name: string; kind: 'physical' | 'aggregate' | 'virtual'; speed: number; up: boolean; adminUp: boolean;
  inBps: number | null; outBps: number | null; utilization: number | null; errorRate: number | null;
}
export interface Device {
  id: string; name: string; host: string; port: number; type: string; vendor: string; model: string; location: string;
  community?: string; snmp_version: '1' | '2c'; parent_id: string | null; simulated: boolean; enabled: boolean;
  status: DeviceStatus; metrics: Metrics; interfaces: NetworkInterface[]; lastPoll: number | null; lastSeen: number | null;
  uptime: number | null; error: string | null; description: string; fault: Fault | null; forecasts?: Forecast[];
}
export interface AlertItem {
  id: number; device_id: string; device_name: string; kind: 'availability' | 'threshold' | 'anomaly'; metric: MetricName;
  severity: Severity; message: string; status: 'active' | 'acknowledged' | 'resolved'; cause_device_id: string | null; cause_name: string | null;
  opened_at: string; acknowledged_by: string | null; resolved_at: string | null;
}
export interface Rule {
  id: number; name: string; metric: MetricName; operator: '>' | '<'; threshold: number; for_seconds: number;
  severity: Severity; device_type: string | null; enabled: boolean;
}
export interface Point { deviceId: string; t: number; value: number }
export interface Overview {
  devices: { total: number; up: number; down: number }; trafficIn: number; trafficOut: number; alerts: AlertItem[];
  traffic: { t: number; value: number }[]; forecasts: Forecast[];
  busiest: { id: string; name: string; type: string; cpu: number; memory: number | null }[];
}
export interface MapNode { id: string; name: string; type: string; location: string; status: DeviceStatus; metrics: Metrics; fault: Fault | null }
export interface MapLink { source: string; target: string; up: boolean; utilization: number | null; bps: number | null }
export interface Topology { nodes: MapNode[]; links: MapLink[] }
export interface ReportRow {
  id: string; name: string; type: string; location: string; availability: number | null; latency: number | null;
  cpu: number | null; cpu_peak: number | null; memory: number | null; utilization_peak: number | null;
}
export interface Meta {
  metrics: Record<MetricName, { label: string; unit: string; help: string }>; deviceTypes: string[]; faults: Record<string, string>;
  demo: boolean; simulator: boolean; thisComputer: boolean; pollIntervalSeconds: number; database: string; webhook: boolean; lastRound: number | null;
}

const KEY = 'cloudnet-token';
export const token = {
  get: () => localStorage.getItem(KEY),
  set: (value: string) => localStorage.setItem(KEY, value),
  clear: () => localStorage.removeItem(KEY),
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  const saved = token.get();
  if (saved) headers.Authorization = `Bearer ${saved}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection.');
  }
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    if (response.status === 401 && saved && !path.startsWith('/auth/login')) window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(response.status, details?.error || `The server answered with an error (${response.status})`);
  }
  return response;
}

const json = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const response = await request(method, path, body);
  return (response.status === 204 ? undefined : await response.json()) as T;
};

export const api = {
  get: <T>(path: string) => json<T>('GET', path),
  post: <T>(path: string, body?: unknown) => json<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => json<T>('PUT', path, body),
  remove: (path: string) => json<void>('DELETE', path),
  async download(path: string, filename: string) {
    const url = URL.createObjectURL(await (await request('GET', path)).blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
