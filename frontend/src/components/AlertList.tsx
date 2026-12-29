import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { api, type AlertItem } from '../api';
import { ago, duration } from '../format';
import { useSession } from '../session';
import { Mark, severityColor } from './Basics';

const word = { critical: 'Critical', warning: 'Warning', info: 'Info' };
const kinds = { availability: '', threshold: '', anomaly: 'Found by anomaly detection' };

function Row({ alert, compact }: { alert: AlertItem; compact?: boolean }) {
  const { can, user } = useSession();
  const queries = useQueryClient();
  const acknowledge = useMutation({
    mutationFn: () => api.post(`/alerts/${alert.id}/acknowledge`),
    onSettled: () => queries.invalidateQueries({ queryKey: ['live'] }),
  });
  const resolved = alert.status === 'resolved';
  const lasted = resolved && alert.resolved_at ? (new Date(alert.resolved_at).getTime() - new Date(alert.opened_at).getTime()) / 1000 : 0;
  const notes = [
    resolved ? `Resolved ${ago(alert.resolved_at)}, lasted ${duration(lasted)}` : `Started ${ago(alert.opened_at)}`,
    alert.acknowledged_by && `Acknowledged by ${alert.acknowledged_by === user?.username ? 'you' : alert.acknowledged_by}`,
    kinds[alert.kind],
  ].filter(Boolean);
  return (
    <Stack component="li" direction="row" flexWrap="wrap" alignItems="flex-start" justifyContent="space-between" gap={1} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 }, opacity: resolved ? 0.75 : 1 }}>
      <Box sx={{ flex: '1 1 240px', minWidth: 0 }}>
        <Stack direction="row" flexWrap="wrap" columnGap={1.5} alignItems="baseline">
          <Box component="span" sx={{ fontSize: 13, color: resolved ? 'text.secondary' : severityColor[alert.severity], fontWeight: 600 }}>
            <Mark color={severityColor[alert.severity]} hollow={resolved}>{word[alert.severity]}</Mark>
          </Box>
          <Typography component={Link} to={`/devices/${encodeURIComponent(alert.device_id)}`} fontWeight={600} sx={{ textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{alert.device_name}</Typography>
        </Stack>
        <Typography sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{alert.message}</Typography>
        <Typography variant="body2" color="text.secondary">{notes.join('. ')}</Typography>
        {acknowledge.isError && <Typography variant="body2" color="error">{acknowledge.error.message}</Typography>}
      </Box>
      {!compact && alert.status === 'active' && can('operator') && (
        <Button size="small" variant="outlined" onClick={() => acknowledge.mutate()} disabled={acknowledge.isPending}>Acknowledge</Button>
      )}
    </Stack>
  );
}

/** Puts the devices that only suffer from another fault under one line, so the cause stands out. */
export default function AlertList({ alerts, compact }: { alerts: AlertItem[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const own = alerts.filter((a) => !a.cause_device_id || a.status === 'resolved');
  const caused = alerts.filter((a) => a.cause_device_id && a.status !== 'resolved');
  const causes = [...new Set(caused.map((a) => a.cause_name))].join(' and ');
  const list = { listStyle: 'none', m: 0, p: 0 };
  return (
    <Box>
      <Box component="ul" sx={list}>{own.map((a) => <Row key={a.id} alert={a} compact={compact} />)}</Box>
      {caused.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <Alert severity="info" variant="outlined" action={<Button color="inherit" size="small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</Button>}>
            {caused.length} more {caused.length === 1 ? 'device is' : 'devices are'} out of reach because of {causes}
          </Alert>
          {open && <Box component="ul" sx={{ ...list, pl: 2 }}>{caused.map((a) => <Row key={a.id} alert={a} compact />)}</Box>}
        </Box>
      )}
    </Box>
  );
}
