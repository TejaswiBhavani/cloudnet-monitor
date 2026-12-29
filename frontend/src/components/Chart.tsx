import { useMemo } from 'react';
import { Box } from '@mui/material';
import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Point, Range } from '../api';
import { clock, metric } from '../format';
import { series as palette, surface } from '../theme';
import { Empty } from './Basics';

interface Props {
  points: Point[];
  names: { id: string; label: string }[];
  unit: string;
  range: Range;
  height?: number;
  limit?: number;
  label: string;
}

/** One line per device. A single device gets a filled area, which reads better alone. */
export default function Chart({ points, names, unit, range, height = 240, limit, label }: Props) {
  const rows = useMemo(() => {
    const byTime = new Map<number, Record<string, number>>();
    for (const p of points) {
      const row = byTime.get(p.t) ?? { t: p.t };
      row[p.deviceId] = p.value;
      byTime.set(p.t, row);
    }
    return [...byTime.values()].sort((a, b) => a.t - b.t);
  }, [points]);
  if (!rows.length) return <Empty title="No readings in this period">New readings appear here after the next poll.</Empty>;

  const single = names.length === 1;
  const shared = [
    <CartesianGrid key="grid" stroke={surface.line} vertical={false} />,
    <XAxis key="x" dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(t: number) => clock(t, range)} stroke="#a3b3bf" tick={{ fontSize: 12 }} tickLine={false} minTickGap={48} />,
    <YAxis key="y" width={78} stroke="#a3b3bf" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => metric(v, unit)} domain={unit === '%' ? [0, 100] : [0, 'auto']} />,
    <Tooltip key="tip" isAnimationActive={false} contentStyle={{ background: surface.raised, border: `1px solid ${surface.line}`, borderRadius: 8 }} labelFormatter={(t: number) => new Date(t).toLocaleString()} formatter={(v: number, name: string) => [metric(v, unit), name]} />,
    limit !== undefined && <ReferenceLine key="limit" y={limit} stroke="#f3b63f" strokeDasharray="5 5" />,
  ];
  const margin = { top: 8, right: 12, bottom: 0, left: 0 };
  return (
    <Box role="img" aria-label={label} sx={{ width: '100%', height }}>
      <ResponsiveContainer>
        {single ? (
          <AreaChart data={rows} margin={margin}>
            {shared}
            <Area dataKey={names[0].id} name={names[0].label} stroke={palette[0]} fill={palette[0]} fillOpacity={0.14} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </AreaChart>
        ) : (
          <LineChart data={rows} margin={margin}>
            {shared}
            <Legend wrapperStyle={{ fontSize: 13, paddingTop: 8 }} />
            {names.map((n, i) => <Line key={n.id} dataKey={n.id} name={n.label} stroke={palette[i % palette.length]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />)}
          </LineChart>
        )}
      </ResponsiveContainer>
    </Box>
  );
}
