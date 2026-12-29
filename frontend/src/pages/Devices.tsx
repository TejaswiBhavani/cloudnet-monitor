import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, TextField, Typography } from '@mui/material';
import type { Device } from '../api';
import { DeviceIcon, Empty, Failure, Loading, PageTitle, Panel, StatusMark, typeName } from '../components/Basics';
import { ago, metric } from '../format';
import { useLiveData } from '../queries';
import { useSession } from '../session';
import DeviceForm from './DeviceForm';

type Column = 'name' | 'status' | 'cpu' | 'memory' | 'utilization' | 'latency';
const columns: [Column, string][] = [['name', 'Device'], ['status', 'Status'], ['cpu', 'CPU'], ['memory', 'Memory'], ['utilization', 'Link use'], ['latency', 'Response']];
const value = (d: Device, c: Column) => (c === 'name' ? d.name.toLowerCase() : c === 'status' ? d.status : d.metrics[c] ?? -1);

export default function Devices() {
  const { data, error, refetch } = useLiveData<Device[]>('/devices');
  const { can } = useSession();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [adding, setAdding] = useState(false);
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: 'name', down: false });
  const shown = useMemo(() => {
    const words = search.toLowerCase();
    return (data ?? [])
      .filter((d) => (!type || d.type === type) && `${d.name} ${d.host} ${d.model} ${d.location}`.toLowerCase().includes(words))
      .sort((a, b) => {
        const [x, y] = [value(a, sort.by), value(b, sort.by)];
        return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
      });
  }, [data, search, type, sort]);
  if (!data) return error ? <Failure error={error} retry={refetch} /> : <Loading />;
  const types = [...new Set(data.map((d) => d.type))].sort();
  return (
    <>
      <PageTitle title="Devices" note={`${data.length} in total`}>
        {can('admin') && <Button variant="contained" onClick={() => setAdding(true)}>Add device</Button>}
      </PageTitle>
      <Panel flush>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} sx={{ p: 2 }}>
          <TextField size="small" type="search" label="Search name, address, model or place" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1, maxWidth: { sm: 420 } }} />
          <TextField size="small" select label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">All types</MenuItem>
            {types.map((t) => <MenuItem key={t} value={t}>{typeName(t)}</MenuItem>)}
          </TextField>
        </Stack>
        {shown.length ? (
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  {columns.map(([key, label]) => (
                    <TableCell key={key} sortDirection={sort.by === key ? (sort.down ? 'desc' : 'asc') : false}>
                      <TableSortLabel active={sort.by === key} direction={sort.by === key && sort.down ? 'desc' : 'asc'} onClick={() => setSort({ by: key, down: sort.by === key ? !sort.down : key !== 'name' })}>{label}</TableSortLabel>
                    </TableCell>
                  ))}
                  <TableCell>Last answer</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((d) => (
                  <TableRow key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/devices/${encodeURIComponent(d.id)}`)}>
                    <TableCell>
                      <Stack direction="row" gap={1.5} alignItems="center" sx={{ minWidth: 200 }}>
                        <DeviceIcon type={d.type} fontSize="small" />
                        <div>
                          <Typography component={Link} to={`/devices/${encodeURIComponent(d.id)}`} onClick={(e) => e.stopPropagation()} fontWeight={600} sx={{ textDecoration: 'none' }}>{d.name}</Typography>
                          <Typography variant="body2" color="text.secondary">{[d.model, d.location].filter(Boolean).join(', ') || d.host}</Typography>
                        </div>
                      </Stack>
                    </TableCell>
                    <TableCell><StatusMark status={d.enabled ? d.status : 'paused'} /></TableCell>
                    <TableCell>{metric(d.metrics.cpu, '%')}</TableCell>
                    <TableCell>{metric(d.metrics.memory, '%')}</TableCell>
                    <TableCell>{metric(d.metrics.utilization, '%')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{metric(d.metrics.latency, 'ms')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{ago(d.lastSeen)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : <Empty title={data.length ? 'No devices match' : 'No devices yet'}>{data.length ? 'Try a different search or type.' : 'Add the first one to start monitoring.'}</Empty>}
      </Panel>
      {adding && <DeviceForm device={null} devices={data} onClose={() => setAdding(false)} />}
    </>
  );
}
