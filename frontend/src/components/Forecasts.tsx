import { Link } from 'react-router-dom';
import { Box, Typography } from '@mui/material';
import type { Forecast } from '../api';
import { duration, metric } from '../format';
import { useMeta } from '../queries';
import { Empty } from './Basics';

export default function Forecasts({ items, showDevice }: { items: Forecast[]; showDevice?: boolean }) {
  const { data: meta } = useMeta();
  if (!items.length) return <Empty title="Nothing is filling up">A forecast appears here when memory or a link climbs steadily for a few hours.</Empty>;
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 2 }}>
      {items.map((f) => (
        <li key={`${f.deviceId}-${f.metric}`}>
          <Typography fontWeight={600}>
            {showDevice && <><Link to={`/devices/${encodeURIComponent(f.deviceId)}`}>{f.deviceName}</Link>: </>}
            {meta?.metrics[f.metric].label ?? f.metric} reaches {f.limit}% in about {duration(f.hoursToLimit * 3600)}
          </Typography>
          <Typography variant="body2" color="text.secondary">Now {metric(f.current, '%')}, rising {metric(f.perHour, '%')} an hour over the past day</Typography>
        </li>
      ))}
    </Box>
  );
}
