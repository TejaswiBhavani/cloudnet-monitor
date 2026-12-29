export function bits(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'No data';
  const units = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
  let n = value;
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i += 1; }
  return `${n >= 100 || i === 0 ? Math.round(n) : Number(n.toFixed(1))} ${units[i]}`;
}

export function metric(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined) return 'No data';
  if (unit === 'bps') return bits(value);
  const n = Math.abs(value) >= 100 ? Math.round(value).toString() : (Math.round(value * 10) / 10).toString();
  return unit === '%' ? `${n}%` : unit === '/s' ? `${n}/s` : `${n} ${unit}`.trim();
}

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Unknown';
  if (seconds < 60) return `${Math.max(0, Math.floor(seconds))} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}

export const ago = (time: string | number | null, now = Date.now()): string => {
  if (time === null) return 'never';
  const seconds = (now - new Date(time).getTime()) / 1000;
  return seconds < 5 ? 'just now' : `${duration(seconds)} ago`;
};

/** Never rounds 99.996 up to "100%", because that would hide an outage. */
export const availability = (value: number | null): string => (
  value === null ? 'No data' : value === 100 ? '100%' : `${(Math.floor(value * 100) / 100).toFixed(2)}%`);

export const clock = (t: number, range: string): string => new Date(t).toLocaleString([], range === '7d'
  ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
