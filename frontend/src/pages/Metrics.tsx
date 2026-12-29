import { useSearchParams } from 'react-router-dom';
import { Autocomplete, Box, MenuItem, Stack, TextField } from '@mui/material';
import type { Device, MetricName, Point, Range } from '../api';
import { Empty, Failure, Loading, PageTitle, Panel, RangePicker } from '../components/Basics';
import Chart from '../components/Chart';
import { useLiveData, useMeta } from '../queries';

export default function Metrics() {
  const { data: meta } = useMeta();
  const { data: devices, error: devicesError, refetch: reload } = useLiveData<Device[]>('/devices');
  // The choices live in the address, so a comparison can be bookmarked or shared.
  const [params, setParams] = useSearchParams();
  const change = (key: string, value: string) => setParams((old) => { old.set(key, value); return old; }, { replace: true });
  const metricName = (meta && params.get('metric')! in meta.metrics ? params.get('metric') : 'cpu') as MetricName;
  const range = (['1h', '6h', '24h', '7d'].includes(params.get('range') ?? '') ? params.get('range') : '24h') as Range;
  const wanted = params.get('devices')?.split(',') ?? devices?.filter((d) => d.type === 'server').slice(0, 4).map((d) => d.id) ?? [];
  const chosen = (devices ?? []).filter((d) => wanted.includes(d.id));
  const { data, error, refetch, isPlaceholderData } = useLiveData<Point[]>(`/series?devices=${chosen.map((d) => encodeURIComponent(d.id)).join(',')}&metric=${metricName}&range=${range}`, chosen.length > 0);
  if (!devices || !meta) return devicesError ? <Failure error={devicesError} retry={reload} /> : <Loading />;
  const info = meta.metrics[metricName];
  return (
    <>
      <PageTitle title="Metrics" note="Compare up to eight devices on one chart."><RangePicker value={range} onChange={(r) => change('range', r)} /></PageTitle>
      <Panel>
        <Stack direction={{ xs: 'column', md: 'row' }} gap={2} sx={{ mb: 3 }}>
          <TextField select label="Metric" value={metricName} onChange={(e) => change('metric', e.target.value)} sx={{ minWidth: 200 }}>
            {Object.entries(meta.metrics).filter(([key]) => key !== 'up').map(([key, m]) => <MenuItem key={key} value={key}>{m.label}</MenuItem>)}
          </TextField>
          <Autocomplete
            multiple fullWidth options={devices} value={chosen} getOptionLabel={(d) => d.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionDisabled={() => chosen.length >= 8} onChange={(_, next) => change('devices', next.map((d) => d.id).join(','))}
            renderInput={(p) => <TextField {...p} label="Devices" helperText={info.help} />}
          />
        </Stack>
        <Box sx={{ minHeight: 420 }}>{!chosen.length ? <Empty title="Choose at least one device" /> : data && !isPlaceholderData
          ? <Chart points={data.filter((p) => chosen.some((d) => d.id === p.deviceId))} names={chosen.map((d) => ({ id: d.id, label: d.name }))} unit={info.unit} range={range} height={420} label={`${info.label} of ${chosen.map((d) => d.name).join(', ')}`} />
          : error ? <Failure error={error} retry={refetch} /> : <Loading />}</Box>
      </Panel>
    </>
  );
}
