import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import { api, type Range, type ReportRow } from '../api';
import { Empty, Failure, Loading, PageTitle, Panel, RangePicker } from '../components/Basics';
import { availability, metric } from '../format';
import { useLiveData } from '../queries';
import { status } from '../theme';

const names: Record<Range, string> = { '1h': 'the past hour', '6h': 'the past 6 hours', '24h': 'the past 24 hours', '7d': 'the past 7 days' };

export default function Reports() {
  const [range, setRange] = useState<Range>('24h');
  const { data, error, refetch } = useLiveData<ReportRow[]>(`/report?range=${range}`);
  const download = useMutation({ mutationFn: () => api.download(`/report?range=${range}&format=csv`, `cloudnet-report-${range}.csv`) });
  const measured = data?.filter((r) => r.availability !== null) ?? [];
  const average = measured.length ? measured.reduce((sum, r) => sum + r.availability!, 0) / measured.length : null;
  return (
    <>
      <PageTitle title="Availability report" note={average === null ? `For ${names[range]}` : `Devices were reachable ${availability(average)} of the time on average over ${names[range]}`}>
        <RangePicker value={range} onChange={setRange} />
        <Button variant="outlined" onClick={() => download.mutate()} disabled={download.isPending}>Download CSV</Button>
        <Button variant="outlined" onClick={() => window.print()}>Print</Button>
      </PageTitle>
      {download.isError && <Alert severity="error" sx={{ mb: 2 }}>{download.error.message}</Alert>}
      {!data ? (error ? <Failure error={error} retry={refetch} /> : <Loading />) : (
        <Panel flush>
          {data.length ? (
            <TableContainer>
              <Table>
                <TableHead><TableRow>{['Device', 'Availability', 'Average response', 'Average CPU', 'Peak CPU', 'Average memory', 'Peak link use'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {data.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}><Link to={`/devices/${encodeURIComponent(r.id)}`}>{r.name}</Link></TableCell>
                      <TableCell sx={{ fontWeight: 600, color: r.availability !== null && r.availability < 99 ? status.warning : undefined }}>{availability(r.availability)}</TableCell>
                      <TableCell>{metric(r.latency, 'ms')}</TableCell><TableCell>{metric(r.cpu, '%')}</TableCell><TableCell>{metric(r.cpu_peak, '%')}</TableCell>
                      <TableCell>{metric(r.memory, '%')}</TableCell><TableCell>{metric(r.utilization_peak, '%')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : <Empty title="No devices to report on" />}
        </Panel>
      )}
    </>
  );
}
