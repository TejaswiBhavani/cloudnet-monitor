import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Divider, IconButton, InputAdornment, Paper, Stack, TextField, Typography } from '@mui/material';
import HideIcon from '@mui/icons-material/VisibilityOffOutlined';
import ShowIcon from '@mui/icons-material/VisibilityOutlined';
import { api } from '../api';
import { Failure, Loading } from '../components/Basics';
import { useSession } from '../session';

export default function Login() {
  const { signIn } = useSession();
  const { data, error: offline, refetch } = useQuery({ queryKey: ['status'], queryFn: () => api.get<{ demo: boolean; setup: boolean }>('/status'), staleTime: 0 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const setup = data?.setup;
  const attempt = (path: '/auth/login' | '/auth/demo' | '/auth/setup', body?: unknown) => {
    setBusy(true);
    setError('');
    signIn(path, body).catch((e: Error) => { setError(e.message); setBusy(false); void refetch(); });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    attempt(setup ? '/auth/setup' : '/auth/login', Object.fromEntries(new FormData(event.currentTarget)));
  };
  const form = data && (
    <Stack component="form" key={setup ? 'setup' : 'login'} onSubmit={submit} gap={2}>
      {setup && (
        <div>
          <Typography variant="h2">Create your account</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Choose any username and password. This first account is the administrator, and you sign in with it from now on.</Typography>
        </div>
      )}
      <TextField name="username" label="Username" autoComplete="username" required fullWidth slotProps={{ htmlInput: { autoCapitalize: 'none', spellCheck: false } }} />
      <TextField
        name="password" label="Password" type={visible ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'} required fullWidth
        helperText={setup && 'At least 10 characters'}
        slotProps={{
          htmlInput: setup ? { minLength: 10, maxLength: 72 } : {},
          input: { endAdornment: <InputAdornment position="end"><IconButton edge="end" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? <HideIcon /> : <ShowIcon />}</IconButton></InputAdornment> },
        }}
      />
      {error && <Alert severity="error">{error}</Alert>}
      <Button type="submit" variant={data.demo && !setup ? 'outlined' : 'contained'} size="large" disabled={busy}>{setup ? 'Create account' : 'Sign in'}</Button>
    </Stack>
  );
  const demo = data?.demo && (
    <div>
      <Button fullWidth size="large" variant={setup ? 'outlined' : 'contained'} onClick={() => attempt('/auth/demo')} disabled={busy}>Explore the demo</Button>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>No account needed. You can look at everything, but not change settings.</Typography>
    </div>
  );
  return (
    <Box component="main" sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 }, border: 1, borderColor: 'divider' }}>
        <img src="/favicon.svg" width={44} height={44} alt="" />
        <Typography variant="h1" sx={{ mt: 2 }}>CloudNet Monitor</Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>See the health of every device on a network, and what caused a fault.</Typography>
        {!data && (offline ? <Failure error={offline} retry={() => void refetch()} /> : <Loading />)}
        {setup ? form : demo}
        {demo && <Divider sx={{ my: 3 }}>{setup ? 'or' : 'or sign in'}</Divider>}
        {setup ? demo : form}
        {data && !setup && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No account, or forgot your password? Ask the administrator. If that is you, the README explains how to reset it.</Typography>
        )}
      </Paper>
    </Box>
  );
}
