import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Divider, Paper, Stack, TextField, Typography } from '@mui/material';
import { api } from '../api';
import { useSession } from '../session';

export default function Login() {
  const { signIn } = useSession();
  const { data } = useQuery({ queryKey: ['status'], queryFn: () => api.get<{ demo: boolean }>('/status') });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = (path: '/auth/login' | '/auth/demo', body?: unknown) => {
    setBusy(true);
    setError('');
    signIn(path, body).catch((e: Error) => { setError(e.message); setBusy(false); });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    attempt('/auth/login', Object.fromEntries(new FormData(event.currentTarget)));
  };
  return (
    <Box component="main" sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 }, border: 1, borderColor: 'divider' }}>
        <img src="/favicon.svg" width={44} height={44} alt="" />
        <Typography variant="h1" sx={{ mt: 2 }}>CloudNet Monitor</Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>See the health of every device on a network, and what caused a fault.</Typography>
        {data?.demo && (
          <>
            <Button fullWidth size="large" variant="contained" onClick={() => attempt('/auth/demo')} disabled={busy}>Explore the demo</Button>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>No account needed. It shows a simulated office network.</Typography>
            <Divider sx={{ my: 3 }}>or sign in</Divider>
          </>
        )}
        <Stack component="form" onSubmit={submit} gap={2}>
          <TextField name="username" label="Username" autoComplete="username" required fullWidth />
          <TextField name="password" label="Password" type="password" autoComplete="current-password" required fullWidth />
          {error && <Alert severity="error">{error}</Alert>}
          <Button type="submit" variant={data?.demo ? 'outlined' : 'contained'} size="large" disabled={busy}>Sign in</Button>
        </Stack>
      </Paper>
    </Box>
  );
}
