import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { api, type AlertItem, type Device, type MetricName, type Point, type Range } from '../api';
import AlertList from '../components/AlertList';
import { Empty, Failure, Loading, Mark, PageTitle, Panel, RangePicker, StatusMark, typeName } from '../components/Basics';
import Chart from '../components/Chart';
import FaultMenu from '../components/FaultMenu';
import Forecasts from '../components/Forecasts';
import { ago, bits, duration, metric } from '../format';
import { useLiveData, useMeta } from '../queries';
import { useSession } from '../session';
import { status } from '../theme';
import DeviceForm from './DeviceForm';

function MetricPanel({ device, name, range, limit }: { device: Device; name: MetricName; range: Range; limit?: number }) {
  const { data: meta } = useMeta();
  const { data, error, refetch } = useLiveData<Point[]>(`/series?devices=${encodeURIComponent(device.id)}&metric=${name}&range=${range}`);
  const info = meta?.metrics[name];
  return (
    <Panel title={info?.label ?? name} action={<Typography fontWeight={600}>{metric(device.metrics[name], info?.unit ?? '')}</Typography>}>
      {data && info ? <Chart points={data} names={[{ id: device.id, label: info.label }]} unit={info.unit} range={range} limit={limit} height={190} label={`${info.label} of ${device.name}`} />
        : error ? <Failure error={error} retry={refetch} /> : <Loading />}
    </Panel>
  );
}

function Details({ id }: { id: string }) {
  const path = encodeURIComponent(id);
  const navigate = useNavigate();
  const queries = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.remove(`/devices/${path}`),
    onSuccess: () => { navigate('/devices'); void queries.invalidateQueries({ queryKey: ['live'] }); },
  });
  // Stop asking about the device once it is being deleted.
  const exists = !remove.isPending && !remove.isSuccess;
  const { data: device, error, refetch } = useLiveData<Device>(`/devices/${path}`, exists);
  const { data: alerts } = useLiveData<AlertItem[]>(`/alerts?status=all&device=${path}`, exists);
  const { can } = useSession();
  const { data: devices } = useLiveData<Device[]>('/devices');
  const [range, setRange] = useState<Range>('1h');
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null);
  if (!device) return error ? <Failure error={error} retry={refetch} /> : <Loading />;
  const parent = devices?.find((d) => d.id === device.parent_id);
  const facts: [string, React.ReactNode][] = [
    ['Status', <StatusMark key="s" status={device.enabled ? device.status : 'paused'} />], ['Running for', device.status === 'up' ? duration(device.uptime) : 'Unknown'],
    ['Last answer', ago(device.lastSeen)], ['Address', `${device.host}:${device.port}`], ['Reports itself as', device.description || 'Unknown'],
    ['Location', device.location || 'Not set'], ['Reached through', parent ? <Link key="p" to={`/devices/${encodeURIComponent(parent.id)}`}>{parent.name}</Link> : 'Connected directly'],
  ];
  return (
    <>
      <PageTitle title={device.name} note={[typeName(device.type), device.model].filter(Boolean).join(', ')}>
        {device.simulated && <FaultMenu deviceId={device.id} fault={device.fault} />}
        {can('admin') && <Button variant="outlined" onClick={() => setDialog('edit')}>Edit</Button>}
        {can('admin') && <Button variant="outlined" color="error" onClick={() => setDialog('delete')}>Delete</Button>}
      </PageTitle>
      {device.status === 'down' && <Alert severity="error" sx={{ mb: 2.5 }}>This device is not answering. Last error: {device.error}.</Alert>}
      <Box sx={{ mb: 2.5 }}>
        <Panel>
          <Box component="dl" sx={{ m: 0, display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            {facts.map(([label, content]) => (
              <div key={label}>
                <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
                <Box component="dd" sx={{ m: 0, mt: 0.25, overflowWrap: 'anywhere' }}>{content}</Box>
              </div>
            ))}
          </Box>
        </Panel>
      </Box>
      <Box sx={{ mb: 2 }}><RangePicker value={range} onChange={setRange} /></Box>
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'repeat(2, minmax(0,1fr))' } }}>
        <MetricPanel device={device} name="cpu" range={range} limit={90} />
        <MetricPanel device={device} name="memory" range={range} limit={90} />
        <MetricPanel device={device} name="traffic_in" range={range} />
        <MetricPanel device={device} name="latency" range={range} />
        <Panel title="Alerts, newest first">{alerts?.length ? <AlertList alerts={alerts.slice(0, 8)} /> : <Empty title="No alerts so far" />}</Panel>
        <Panel title="Capacity forecast"><Forecasts items={device.forecasts ?? []} /></Panel>
      </Box>
      <Box sx={{ mt: 2.5 }}>
        <Panel title="Interfaces" flush>
          {device.interfaces.length ? (
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow>{['Name', 'State', 'Speed', 'In', 'Out', 'Use', 'Errors'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {device.interfaces.map((i) => (
                    <TableRow key={i.index} sx={{ '& td': { whiteSpace: 'nowrap' } }}>
                      <TableCell>{i.name}</TableCell>
                      <TableCell>{device.status === 'down' ? 'Unknown' : <Mark color={i.up ? status.up : i.adminUp ? status.critical : status.unknown} hollow={!i.adminUp}>{i.up ? 'Up' : i.adminUp ? 'Down' : 'Turned off'}</Mark>}</TableCell>
                      <TableCell>{bits(i.speed)}</TableCell><TableCell>{bits(i.inBps)}</TableCell><TableCell>{bits(i.outBps)}</TableCell>
                      <TableCell>{metric(i.utilization, '%')}</TableCell><TableCell>{metric(i.errorRate, '/s')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : <Empty title="No interfaces reported" />}
        </Panel>
      </Box>
      {dialog === 'edit' && <DeviceForm device={device} devices={devices ?? []} onClose={() => setDialog(null)} />}
      <Dialog open={dialog === 'delete'} onClose={() => setDialog(null)}>
        <DialogTitle>Delete {device.name}?</DialogTitle>
        <DialogContent>
          <DialogContentText>Its readings and alerts are deleted too. This cannot be undone.</DialogContentText>
          {remove.isError && <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => remove.mutate()} disabled={remove.isPending}>Delete device</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export default function DeviceDetail() {
  const { id = '' } = useParams();
  // The key gives each device a fresh page, so one never shows another's readings while loading.
  return <Details key={id} id={id} />;
}
