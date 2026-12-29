import { Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Alert, AppBar, Badge, Box, Button, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Stack, Toolbar, Typography } from '@mui/material';
import AlertsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import DevicesIcon from '@mui/icons-material/DnsOutlined';
import MapIcon from '@mui/icons-material/HubOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import MetricsIcon from '@mui/icons-material/ShowChart';
import OverviewIcon from '@mui/icons-material/SpaceDashboardOutlined';
import ReportsIcon from '@mui/icons-material/AssignmentOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import type { AlertItem } from '../api';
import { useLiveData, useMeta } from '../queries';
import { useSession } from '../session';
import { status } from '../theme';
import { Loading, Mark } from './Basics';

const WIDTH = 232;
const pages = [
  ['/', 'Overview', OverviewIcon], ['/devices', 'Devices', DevicesIcon], ['/map', 'Network map', MapIcon], ['/metrics', 'Metrics', MetricsIcon],
  ['/alerts', 'Alerts', AlertsIcon], ['/reports', 'Reports', ReportsIcon], ['/settings', 'Settings', SettingsIcon],
] as const;

export default function Shell() {
  const { user, live, signOut } = useSession();
  const { data: alerts } = useLiveData<AlertItem[]>('/alerts');
  const { data: meta } = useMeta();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const urgent = alerts?.filter((a) => a.status === 'active' && !a.cause_device_id).length ?? 0;
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
    const page = pages.find(([path]) => (path === '/' ? pathname === '/' : pathname.startsWith(path)));
    document.title = `${page?.[1] ?? 'Page not found'} | CloudNet Monitor`;
  }, [pathname]);

  const menu = (
    <Stack sx={{ height: '100%', p: 1.5 }}>
      <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 1, py: 1.5, mb: 1 }}>
        <img src="/favicon.svg" width={28} height={28} alt="" />
        <Typography fontWeight={650}>CloudNet Monitor</Typography>
      </Stack>
      <List component="nav" aria-label="Main" sx={{ flex: 1 }}>
        {pages.map(([path, label, Icon]) => (
          <ListItemButton key={path} component={NavLink} to={path} end={path === '/'} sx={{ borderRadius: 2, mb: 0.25, color: 'text.secondary', '&.active': { bgcolor: 'rgba(143,208,255,0.12)', color: 'text.primary' } }}>
            <ListItemIcon sx={{ minWidth: 38, color: 'inherit' }}>
              <Badge color="error" badgeContent={path === '/alerts' ? urgent : 0}><Icon fontSize="small" /></Badge>
            </ListItemIcon>
            <ListItemText primary={label} />
          </ListItemButton>
        ))}
      </List>
      <Box sx={{ px: 1, pt: 1.5, borderTop: 1, borderColor: 'divider', fontSize: 14 }}>
        <Mark color={live ? status.up : status.warning} hollow={!live}>{live ? 'Live' : 'Reconnecting'}</Mark>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary" noWrap>{user!.demo ? 'Demo visitor' : `${user!.username} (${user!.role})`}</Typography>
          <Button size="small" onClick={signOut}>Sign out</Button>
        </Stack>
      </Box>
    </Stack>
  );
  const paper = { width: WIDTH, borderColor: 'divider', bgcolor: 'background.paper' };
  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', '@media print': { '.no-print, nav, header': { display: 'none !important' } } }}>
      <Button href="#main" className="no-print" variant="contained" sx={{ position: 'fixed', top: 8, left: 8, zIndex: 2000, transform: 'translateY(-200%)', '&:focus': { transform: 'none' } }}>Skip to content</Button>
      <AppBar position="fixed" elevation={0} sx={{ display: { md: 'none' }, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar>
          <IconButton edge="start" color="inherit" aria-label="Open menu" onClick={() => setOpen(true)}>
            <Badge color="error" variant="dot" invisible={!urgent}><MenuIcon /></Badge>
          </IconButton>
          <Typography fontWeight={650} sx={{ ml: 1 }}>CloudNet Monitor</Typography>
        </Toolbar>
      </AppBar>
      <Drawer open={open} onClose={() => setOpen(false)} sx={{ display: { md: 'none' } }} slotProps={{ paper: { sx: paper } }}>{menu}</Drawer>
      <Drawer variant="permanent" className="no-print" sx={{ display: { xs: 'none', md: 'block' }, width: WIDTH, flexShrink: 0 }} slotProps={{ paper: { sx: paper } }}>{menu}</Drawer>
      <Box component="main" id="main" sx={{ flex: 1, minWidth: 0, p: { xs: 2, sm: 3, lg: 4 }, pt: { xs: 11, md: 4 }, maxWidth: 1480, mx: 'auto' }}>
        {meta?.demo && user!.demo && (
          <Alert severity="info" variant="outlined" className="no-print" sx={{ mb: 3 }}>
            You are looking at a simulated office network. The devices are invented, but they are polled over real SNMP. Open one to break it and watch what happens.{meta.thisComputer && ' "This computer" is the exception: its readings are real.'}
          </Alert>
        )}
        <Suspense fallback={<Loading />}><Outlet /></Suspense>
      </Box>
    </Box>
  );
}
