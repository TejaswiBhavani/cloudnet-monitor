import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Menu, MenuItem, Snackbar } from '@mui/material';
import { api, type Fault } from '../api';
import { useMeta } from '../queries';
import { useSession } from '../session';

/** Demo only: breaks a simulated device for three minutes so people can watch the monitor react. */
export default function FaultMenu({ deviceId, fault, label = 'Simulate a fault' }: { deviceId: string; fault: Fault | null; label?: string }) {
  const { can } = useSession();
  const { data: meta } = useMeta();
  const queries = useQueryClient();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const refresh = () => queries.invalidateQueries({ queryKey: ['live'] });
  const start = useMutation({
    mutationFn: (type: string) => api.post<Fault>('/faults', { device: deviceId, type }),
    onSuccess: (created) => setMessage(`${created.label}. The monitor should notice within a minute, and the fault ends by itself after 3 minutes.`),
    onSettled: refresh,
  });
  const stop = useMutation({ mutationFn: () => api.remove(`/faults/${encodeURIComponent(deviceId)}`), onSettled: refresh });
  if (!meta?.simulator || !can('operator')) return null;
  const error = start.error ?? stop.error;
  return (
    <>
      {fault
        ? <Button variant="outlined" color="warning" onClick={() => stop.mutate()} disabled={stop.isPending}>End simulated fault</Button>
        : <Button variant="outlined" onClick={(e) => setAnchor(e.currentTarget)} disabled={start.isPending} aria-haspopup="menu">{label}</Button>}
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        {Object.entries(meta.faults).map(([type, name]) => <MenuItem key={type} onClick={() => { setAnchor(null); start.mutate(type); }}>{name}</MenuItem>)}
      </Menu>
      <Snackbar open={Boolean(message || error)} autoHideDuration={9000} onClose={() => { setMessage(null); start.reset(); stop.reset(); }}>
        <Alert severity={error ? 'error' : 'info'} variant="filled">{error?.message ?? message}</Alert>
      </Snackbar>
    </>
  );
}
