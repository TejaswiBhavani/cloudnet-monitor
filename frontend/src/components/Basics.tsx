import type { ReactNode } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import AccessPointIcon from '@mui/icons-material/Wifi';
import FirewallIcon from '@mui/icons-material/SecurityOutlined';
import OtherIcon from '@mui/icons-material/DevicesOther';
import PrinterIcon from '@mui/icons-material/PrintOutlined';
import RouterIcon from '@mui/icons-material/RouterOutlined';
import ServerIcon from '@mui/icons-material/DnsOutlined';
import SwitchIcon from '@mui/icons-material/HubOutlined';
import UpsIcon from '@mui/icons-material/BatteryChargingFullOutlined';
import type { DeviceStatus, Range, Severity } from '../api';
import { status as colors } from '../theme';

const icons = { router: RouterIcon, switch: SwitchIcon, firewall: FirewallIcon, server: ServerIcon, access_point: AccessPointIcon, printer: PrinterIcon, ups: UpsIcon, other: OtherIcon };
export function DeviceIcon({ type, ...props }: { type: string; fontSize?: 'small' | 'medium'; color?: 'inherit' }) {
  const Icon = icons[type as keyof typeof icons] ?? OtherIcon;
  return <Icon {...props} />;
}
export const typeName = (type: string) => (type === 'access_point' ? 'Access point' : type === 'ups' ? 'UPS' : type[0].toUpperCase() + type.slice(1));

const states: Record<DeviceStatus, [string, string]> = {
  up: ['Up', colors.up], down: ['Down', colors.critical], unknown: ['Waiting for first poll', colors.unknown], paused: ['Paused', colors.unknown],
};
export const statusColor = (status: DeviceStatus) => states[status][1];
export const severityColor: Record<Severity, string> = { critical: colors.critical, warning: colors.warning, info: colors.info };

export function Mark({ color, children, hollow }: { color: string; children: ReactNode; hollow?: boolean }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, whiteSpace: 'nowrap' }}>
      <Box component="span" aria-hidden sx={{ width: 9, height: 9, borderRadius: '50%', border: `2px solid ${color}`, bgcolor: hollow ? 'transparent' : color, flexShrink: 0 }} />
      {children}
    </Box>
  );
}
export const StatusMark = ({ status }: { status: DeviceStatus }) => <Mark color={states[status][1]} hollow={status !== 'up' && status !== 'down'}>{states[status][0]}</Mark>;

export function Panel({ title, action, children, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <Paper component="section" sx={{ p: flush ? 0 : { xs: 2, sm: 2.5 }, border: 1, borderColor: 'divider', minWidth: 0, overflow: 'hidden' }}>
      {(title || action) && (
        <Stack direction="row" flexWrap="wrap" alignItems="center" justifyContent="space-between" gap={1} sx={{ minHeight: 34, mb: flush ? 0 : 2, p: flush ? 2.5 : 0, pb: flush ? 1.5 : 0 }}>
          {typeof title === 'string' ? <Typography variant="h2">{title}</Typography> : title}
          {action}
        </Stack>
      )}
      {children}
    </Paper>
  );
}

export function PageTitle({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <Stack direction="row" flexWrap="wrap" alignItems="flex-end" justifyContent="space-between" gap={2} sx={{ mb: 3 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h1">{title}</Typography>
        {note && <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: '70ch' }}>{note}</Typography>}
      </Box>
      {children && <Stack direction="row" flexWrap="wrap" gap={1} className="no-print">{children}</Stack>}
    </Stack>
  );
}

export const Loading = () => (
  <Box role="status" aria-label="Loading" sx={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><CircularProgress size={32} /></Box>
);

export function Failure({ error, retry }: { error: Error; retry?: () => void }) {
  return <Alert severity="error" action={retry && <Button color="inherit" onClick={retry}>Try again</Button>}>{error.message}</Alert>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Box sx={{ py: 4, px: 2, textAlign: 'center' }}>
      <Typography fontWeight={600}>{title}</Typography>
      {children && <Typography color="text.secondary" sx={{ mt: 0.5 }}>{children}</Typography>}
    </Box>
  );
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, next: Range | null) => next && onChange(next)} aria-label="Time range">
      {(['1h', '6h', '24h', '7d'] as const).map((r) => <ToggleButton key={r} value={r} sx={{ px: 1.75, textTransform: 'none' }}>{r}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}
