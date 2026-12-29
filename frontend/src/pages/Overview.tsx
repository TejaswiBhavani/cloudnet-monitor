import { Link } from 'react-router-dom';
import { Box, Button, LinearProgress, Typography } from '@mui/material';
import type { Overview as Data, Topology } from '../api';
import AlertList from '../components/AlertList';
import { Empty, Failure, Loading, PageTitle, Panel } from '../components/Basics';
import Chart from '../components/Chart';
import Forecasts from '../components/Forecasts';
import NetworkMap from '../components/NetworkMap';
import { bits, metric } from '../format';
import { useLiveData } from '../queries';

function headline({ devices, alerts }: Data): string {
  const { total, up, down } = devices;
  if (!total) return 'No devices are being monitored';
  // Name the culprit when one fault explains every outage.
  const causes = alerts.filter((a) => a.kind === 'availability' && !a.cause_device_id);
  if (down && causes.length === 1) return down === 1 ? `${causes[0].device_name} is down` : `${causes[0].device_name} is down, cutting off ${down - 1} more`;
  if (down) return `${down} of ${total} devices ${down === 1 ? 'is' : 'are'} down`;
  if (up < total) return `Checking ${total} devices`;
  return alerts.length ? `All ${total} devices are up, ${alerts.length} ${alerts.length === 1 ? 'needs' : 'alerts need'} a look` : `All ${total} devices are up`;
}

export default function Overview() {
  const { data, error, refetch } = useLiveData<Data>('/overview');
  const map = useLiveData<Topology>('/topology');
  if (!data) return error ? <Failure error={error} retry={refetch} /> : <Loading />;
  return (
    <>
      <PageTitle title={headline(data)} note={`${bits(data.trafficIn)} in and ${bits(data.trafficOut)} out across all interfaces`} />
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1.75fr) minmax(0,1fr)' } }}>
        <Panel title="Network map">{map.data ? <NetworkMap topology={map.data} /> : map.error ? <Failure error={map.error} retry={map.refetch} /> : <Loading />}</Panel>
        <Panel title="Open alerts" action={<Button size="small" component={Link} to="/alerts">All alerts</Button>}>
          {data.alerts.length ? <AlertList alerts={data.alerts} compact /> : <Empty title="No open alerts">Every reading is within its limits.</Empty>}
        </Panel>
        <Panel title="Traffic in, past 24 hours">
          <Chart points={data.traffic.map((p) => ({ ...p, deviceId: 'all' }))} names={[{ id: 'all', label: 'All devices' }]} unit="bps" range="24h" label="Total traffic received by all devices over the past 24 hours" />
        </Panel>
        <Panel title="Capacity forecast"><Forecasts items={data.forecasts} showDevice /></Panel>
        <Box sx={{ gridColumn: '1 / -1' }}>
          <Panel title="Busiest processors">
            {data.busiest.length ? (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
                {data.busiest.map((d) => (
                  <Box key={d.id}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
                      <Typography component={Link} to={`/devices/${encodeURIComponent(d.id)}`} sx={{ textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{d.name}</Typography>
                      <Typography fontWeight={600}>{metric(d.cpu, '%')}</Typography>
                    </Box>
                    <LinearProgress variant="determinate" value={Math.min(100, d.cpu)} color={d.cpu > 90 ? 'error' : 'primary'} aria-label={`${d.name} CPU`} sx={{ height: 6, borderRadius: 3 }} />
                  </Box>
                ))}
              </Box>
            ) : <Empty title="No processor readings yet" />}
          </Panel>
        </Box>
      </Box>
    </>
  );
}
