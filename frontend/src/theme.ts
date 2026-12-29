import { createTheme } from '@mui/material/styles';

/** Green, amber and red only ever mean device status. Links, buttons and charts use other colours. */
export const status = { up: '#5cc98f', warning: '#f3b63f', critical: '#ff6f5e', info: '#8fb4cf', unknown: '#7d8d99' };
export const surface = { page: '#10161c', panel: '#172028', raised: '#1f2b35', line: '#2b3944' };
export const series = ['#7fc4f5', '#f59ac0', '#c3a6ff', '#f2d08a', '#74dcd0', '#f0977a', '#a9c26b', '#c9d4dc'];

export const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#8fd0ff', contrastText: '#0d1a24' },
    success: { main: status.up }, warning: { main: status.warning }, error: { main: status.critical }, info: { main: status.info },
    background: { default: surface.page, paper: surface.panel },
    text: { primary: '#e8eef2', secondary: '#a3b3bf' },
    divider: surface.line,
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: '"Instrument Sans Variable", system-ui, sans-serif',
    h1: { fontSize: 'clamp(1.55rem, 1.2rem + 1.4vw, 2.2rem)', fontWeight: 650, letterSpacing: '-0.02em', lineHeight: 1.2 },
    h2: { fontSize: '1.05rem', fontWeight: 620 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiCssBaseline: { styleOverrides: { body: { fontVariantNumeric: 'tabular-nums' }, a: { color: 'inherit' }, '@media print': { body: { background: '#fff' } } } },
    MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTableCell: { styleOverrides: { head: { color: '#a3b3bf', fontWeight: 550, whiteSpace: 'nowrap' }, root: { borderColor: surface.line } } },
    MuiTooltip: { styleOverrides: { tooltip: { fontSize: '0.8rem', background: '#2b3944' } } },
  },
});
