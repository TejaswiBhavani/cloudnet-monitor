import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Stack, Typography } from '@mui/material';
import type { MapLink, Topology } from '../api';
import { bits, metric } from '../format';
import { status as colors, surface } from '../theme';
import { DeviceIcon, Empty, Mark, statusColor } from './Basics';
import { layout } from './layout';

const linkColor = (link: MapLink) => (!link.up ? colors.critical : (link.utilization ?? 0) > 85 ? colors.warning : '#6f8797');
// Thicker means more traffic. The scale is logarithmic, because links range from kilobits to gigabits.
const linkWidth = (bps: number | null) => (bps && bps > 1000 ? Math.min(7, 1.5 + Math.log10(bps / 1000) * 0.8) : 1.5);

export default function NetworkMap({ topology }: { topology: Topology }) {
  const navigate = useNavigate();
  const { placed, paths, width, height } = useMemo(() => layout(topology), [topology]);
  if (!placed.length) return <Empty title="No devices yet">Add a device and its place in the network shows up here.</Empty>;

  return (
    <Box>
      <Box sx={{ overflowX: 'auto', pb: 1 }} tabIndex={0} role="group" aria-label="Network map. Scroll sideways to see more.">
        <Box
          component="svg" viewBox={`0 0 ${width} ${height}`}
          sx={{
            display: 'block', width: '100%', minWidth: Math.min(width, 480), maxWidth: width * 1.6, mx: 'auto',
            '@keyframes flow': { to: { strokeDashoffset: -28 } },
            '& .flow': { strokeDasharray: '3 11', strokeLinecap: 'round', animation: 'flow linear infinite' },
            '@media (prefers-reduced-motion: reduce)': { '& .flow': { animation: 'none' } },
            '& a': { cursor: 'pointer', outline: 'none' }, '& a:hover circle, & a:focus-visible circle': { fill: '#2b3944' }, '& a:focus-visible circle': { strokeWidth: 4 },
          }}
        >
          {paths.map(({ link, d }) => (
            <g key={link.target} fill="none">
              <path d={d} stroke={linkColor(link)} strokeOpacity={link.up ? 0.45 : 0.9} strokeWidth={linkWidth(link.bps)} strokeDasharray={link.up ? undefined : '6 6'}>
                <title>{link.up ? `${bits(link.bps)}, ${metric(link.utilization, '%')} of capacity` : 'No connection'}</title>
              </path>
              {link.up && link.bps !== null && (
                <path className="flow" d={d} stroke="#d7e6f0" strokeWidth={2} style={{ animationDuration: `${Math.max(0.5, 3 - (link.utilization ?? 0) / 38)}s` }} />
              )}
            </g>
          ))}
          {placed.map(({ node, x, y }) => {
            const color = statusColor(node.status);
            const go = () => navigate(`/devices/${encodeURIComponent(node.id)}`);
            const detail = node.status === 'up' ? `CPU ${metric(node.metrics.cpu, '%')}` : node.status === 'down' ? 'Down' : node.status === 'paused' ? 'Paused' : 'Waiting';
            return (
              <a key={node.id} href={`/devices/${encodeURIComponent(node.id)}`} onClick={(e) => { if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); go(); } }} aria-label={`${node.name}, ${detail}`}>
                <circle cx={x} cy={y} r={19} fill={surface.raised} stroke={color} strokeWidth={2.5} />
                <svg x={x - 10} y={y - 10} width={20} height={20} color="#e8eef2"><DeviceIcon type={node.type} /></svg>
                {/* The outline keeps names readable where a link passes behind them. */}
                <g textAnchor="middle" paintOrder="stroke" stroke={surface.panel} strokeWidth={5} strokeLinejoin="round">
                  <text x={x} y={y + 35} fill="#e8eef2" fontSize={13} fontWeight={600}>{node.name}</text>
                  <text x={x} y={y + 50} fill={node.status === 'down' ? colors.critical : '#a3b3bf'} fontSize={12}>{detail}</text>
                </g>
              </a>
            );
          })}
        </Box>
      </Box>
      <Stack direction="row" flexWrap="wrap" columnGap={2.5} rowGap={0.5} sx={{ color: 'text.secondary', fontSize: 13, mt: 1 }}>
        <Mark color={colors.up}>Up</Mark>
        <Mark color={colors.critical}>Down</Mark>
        <Typography variant="inherit">Thicker line: more traffic</Typography>
        <Typography variant="inherit">Faster dots: fuller link</Typography>
      </Stack>
    </Box>
  );
}
