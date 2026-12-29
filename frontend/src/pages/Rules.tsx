import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField } from '@mui/material';
import { api, type Rule } from '../api';
import { Empty, Failure, Loading, Mark, Panel, severityColor, typeName } from '../components/Basics';
import { duration } from '../format';
import { useMeta } from '../queries';
import { useSession } from '../session';

type Draft = Omit<Rule, 'id'> & { id?: number };
const blank: Draft = { name: '', metric: 'cpu', operator: '>', threshold: 90, for_seconds: 60, severity: 'warning', device_type: null, enabled: true };

function RuleForm({ rule, onClose }: { rule: Draft; onClose: () => void }) {
  const { data: meta } = useMeta();
  const queries = useQueryClient();
  const [form, setForm] = useState({ ...rule, threshold: String(rule.threshold), for_seconds: String(rule.for_seconds), device_type: rule.device_type ?? '' });
  const refresh = () => { void queries.invalidateQueries({ queryKey: ['rules'] }); onClose(); };
  const save = useMutation({
    mutationFn: () => {
      const { id, ...rest } = form;
      const body = { ...rest, threshold: Number(form.threshold), for_seconds: Number(form.for_seconds), device_type: form.device_type || null };
      return id ? api.put(`/rules/${id}`, body) : api.post('/rules', body);
    },
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: () => api.remove(`/rules/${form.id}`), onSuccess: refresh });
  const field = (key: keyof typeof form, label: string, extra = {}) => <TextField label={label} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} fullWidth required {...extra} />;
  const unit = meta?.metrics[form.metric].unit;
  const error = save.error ?? remove.error;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <DialogTitle>{form.id ? 'Edit rule' : 'Add a rule'}</DialogTitle>
        <DialogContent>
          <Stack gap={2} sx={{ pt: 1 }}>
            {field('name', 'Name', { autoFocus: true })}
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
              {field('metric', 'When', { select: true, children: Object.entries(meta?.metrics ?? {}).filter(([k]) => k !== 'up').map(([k, m]) => <MenuItem key={k} value={k}>{m.label}</MenuItem>) })}
              {field('operator', 'Is', { select: true, children: [<MenuItem key="a" value=">">above</MenuItem>, <MenuItem key="b" value="<">below</MenuItem>] })}
              {field('threshold', unit ? `Limit (${unit})` : 'Limit', { type: 'number', slotProps: { htmlInput: { step: 'any' } } })}
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
              {field('for_seconds', 'For at least (seconds)', { type: 'number', slotProps: { htmlInput: { min: 0 } } })}
              {field('severity', 'Severity', { select: true, children: ['info', 'warning', 'critical'].map((s) => <MenuItem key={s} value={s}>{typeName(s)}</MenuItem>) })}
            </Stack>
            {field('device_type', 'Applies to', { select: true, required: false, slotProps: { select: { displayEmpty: true }, inputLabel: { shrink: true } }, children: [<MenuItem key="" value="">All devices</MenuItem>, ...(meta?.deviceTypes ?? []).map((t) => <MenuItem key={t} value={t}>{typeName(t)}</MenuItem>)] })}
            {error && <Alert severity="error">{error.message}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          {form.id && <Button color="error" onClick={() => remove.mutate()} disabled={remove.isPending} sx={{ mr: 'auto' }}>Delete rule</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>Save rule</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export default function Rules() {
  const { can } = useSession();
  const { data: meta } = useMeta();
  const queries = useQueryClient();
  const { data, error, refetch } = useQuery({ queryKey: ['rules'], queryFn: () => api.get<Rule[]>('/rules') });
  const [editing, setEditing] = useState<Draft | null>(null);
  const toggle = useMutation({
    mutationFn: ({ id, ...rule }: Rule) => api.put(`/rules/${id}`, { ...rule, enabled: !rule.enabled }),
    onSettled: () => queries.invalidateQueries({ queryKey: ['rules'] }),
  });
  const admin = can('admin');
  if (!data) return error ? <Failure error={error} retry={() => void refetch()} /> : <Loading />;
  return (
    <Panel flush title="Rules" action={admin && <Button variant="contained" size="small" onClick={() => setEditing(blank)}>Add rule</Button>}>
      {!admin && <Alert severity="info" variant="outlined" sx={{ mx: 2.5, mb: 1 }}>Only administrators can change rules.</Alert>}
      {toggle.isError && <Alert severity="error" sx={{ mx: 2.5 }}>{toggle.error.message}</Alert>}
      {data.length ? (
        <TableContainer>
          <Table>
            <TableHead><TableRow><TableCell>On</TableCell><TableCell>Rule</TableCell><TableCell>Condition</TableCell><TableCell>Applies to</TableCell><TableCell>Severity</TableCell>{admin && <TableCell />}</TableRow></TableHead>
            <TableBody>
              {data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><Switch checked={r.enabled} disabled={!admin || toggle.isPending} onChange={() => toggle.mutate(r)} slotProps={{ input: { 'aria-label': `Turn on ${r.name}` } }} /></TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell sx={{ minWidth: 220 }}>{meta?.metrics[r.metric].label ?? r.metric} {r.operator === '>' ? 'above' : 'below'} {r.threshold}{meta?.metrics[r.metric].unit}{r.for_seconds > 0 && ` for ${duration(r.for_seconds)}`}</TableCell>
                  <TableCell>{r.device_type ? typeName(r.device_type) : 'All devices'}</TableCell>
                  <TableCell><Mark color={severityColor[r.severity]}>{typeName(r.severity)}</Mark></TableCell>
                  {admin && <TableCell align="right"><Button size="small" onClick={() => setEditing(r)}>Edit</Button></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : <Empty title="No rules">You still get alerts for outages and unusual readings.</Empty>}
      {editing && <RuleForm rule={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}
