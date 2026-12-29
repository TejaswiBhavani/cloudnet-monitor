import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { api, type Role } from '../api';
import { Failure, Loading, PageTitle, Panel } from '../components/Basics';
import { useMeta } from '../queries';
import { useSession } from '../session';

const roles: Record<Role, string> = { viewer: 'Viewer: can only look', operator: 'Operator: can acknowledge alerts', admin: 'Administrator: can change everything' };

function Password() {
  const [form, setForm] = useState({ current: '', next: '' });
  const save = useMutation({ mutationFn: () => api.post('/auth/password', form), onSuccess: () => setForm({ current: '', next: '' }) });
  return (
    <Panel title="Change your password">
      <Stack component="form" gap={2} onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <TextField label="Current password" type="password" autoComplete="current-password" required value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
        <TextField label="New password" type="password" autoComplete="new-password" required helperText="At least 10 characters" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
        {save.isError && <Alert severity="error">{save.error.message}</Alert>}
        {save.isSuccess && <Alert severity="success">Password changed</Alert>}
        <Button type="submit" variant="contained" disabled={save.isPending} sx={{ alignSelf: 'flex-start' }}>Change password</Button>
      </Stack>
    </Panel>
  );
}

function People() {
  const { user } = useSession();
  const queries = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['users'], queryFn: () => api.get<{ id: number; username: string; role: Role }[]>('/users') });
  const blank = { username: '', password: '', role: 'viewer' as Role };
  const [form, setForm] = useState(blank);
  const refresh = () => queries.invalidateQueries({ queryKey: ['users'] });
  const add = useMutation({ mutationFn: () => api.post('/users', form), onSuccess: () => { setForm(blank); return refresh(); } });
  const remove = useMutation({ mutationFn: (id: number) => api.remove(`/users/${id}`), onSettled: refresh });
  const problem = add.error ?? remove.error;
  return (
    <Panel title="People">
      {data ? data.map((u) => (
        <Stack key={u.id} direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <div><Typography fontWeight={600}>{u.username}</Typography><Typography variant="body2" color="text.secondary">{roles[u.role]}</Typography></div>
          {u.id === user?.id ? <Typography variant="body2" color="text.secondary">You</Typography> : <Button color="error" size="small" disabled={remove.isPending} onClick={() => window.confirm(`Delete the account "${u.username}"?`) && remove.mutate(u.id)}>Delete</Button>}
        </Stack>
      )) : error ? <Failure error={error} /> : <Loading />}
      <Stack component="form" gap={2} sx={{ mt: 3 }} onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate(); }}>
        <Typography fontWeight={600}>Add someone</Typography>
        <TextField label="Username" required autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        <TextField label="Password" type="password" autoComplete="new-password" required helperText="At least 10 characters" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <TextField label="Role" select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{Object.entries(roles).map(([r, label]) => <MenuItem key={r} value={r}>{label}</MenuItem>)}</TextField>
        {problem && <Alert severity="error">{problem.message}</Alert>}
        <Button type="submit" variant="contained" disabled={add.isPending} sx={{ alignSelf: 'flex-start' }}>Add account</Button>
      </Stack>
    </Panel>
  );
}

export default function Settings() {
  const { user, can } = useSession();
  const { data: meta } = useMeta();
  const facts = meta && [
    ['Polling', `Every ${meta.pollIntervalSeconds} seconds`], ['Database', meta.database === 'postgresql' ? 'PostgreSQL' : meta.database === 'embedded' ? 'Built in, saved to disk' : 'Built in, resets when the server restarts'],
    ['Simulated network', meta.simulator ? 'On' : 'Off'], ['Alert messages to a webhook', meta.webhook ? 'On' : 'Off'],
  ];
  return (
    <>
      <PageTitle title="Settings" note={user!.demo ? 'The demo account cannot change settings.' : `Signed in as ${user!.username}`} />
      <Box sx={{ display: 'grid', gap: 2.5, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2, minmax(0,1fr))' } }}>
        <Panel title="This installation">
          {facts ? facts.map(([label, value]) => (
            <Stack key={label} direction="row" flexWrap="wrap" justifyContent="space-between" columnGap={2} sx={{ py: 1, borderBottom: 1, borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}>
              <Typography color="text.secondary">{label}</Typography><Typography>{value}</Typography>
            </Stack>
          )) : <Loading />}
        </Panel>
        {!user!.demo && <Password />}
        {can('admin') && <People />}
      </Box>
    </>
  );
}
