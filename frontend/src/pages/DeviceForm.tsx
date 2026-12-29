import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, TextField } from '@mui/material';
import { api, type Device } from '../api';
import { typeName } from '../components/Basics';
import { useMeta } from '../queries';

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export default function DeviceForm({ device, devices, onClose }: { device: Device | null; devices: Device[]; onClose: () => void }) {
  const { data: meta } = useMeta();
  const queries = useQueryClient();
  const [form, setForm] = useState({
    name: device?.name ?? '', host: device?.host ?? '', port: String(device?.port ?? 161), type: device?.type ?? 'switch', vendor: device?.vendor ?? 'generic',
    model: device?.model ?? '', location: device?.location ?? '', community: device?.community ?? 'public', snmp_version: device?.snmp_version ?? '2c',
    parent_id: device?.parent_id ?? '', enabled: device?.enabled ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, port: Number(form.port), parent_id: form.parent_id || null };
      return device ? api.put(`/devices/${encodeURIComponent(device.id)}`, body) : api.post('/devices', { ...body, id: slug(form.name) });
    },
    onSuccess: async () => { await queries.invalidateQueries({ queryKey: ['live'] }); onClose(); },
  });
  const field = (key: keyof typeof form, label: string, extra = {}) => (
    <TextField label={label} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} fullWidth {...extra} />
  );
  const locked = Boolean(device?.simulated);
  const row = { direction: { xs: 'column', sm: 'row' }, gap: 2 } as const;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <DialogTitle>{device ? `Edit ${device.name}` : 'Add a device'}</DialogTitle>
        <DialogContent>
          <Stack gap={2} sx={{ pt: 1 }}>
            {field('name', 'Name', { required: true, autoFocus: true })}
            <Stack {...row}>
              {field('host', 'IP address or host name', { required: true, disabled: locked, helperText: locked ? 'Simulated devices keep their address' : 'It must answer SNMP from this server' })}
              {field('port', 'SNMP port', { required: true, type: 'number', disabled: locked, sx: { maxWidth: { sm: 140 } } })}
            </Stack>
            <Stack {...row}>
              {field('type', 'Type', { select: true, children: (meta?.deviceTypes ?? [form.type]).map((t) => <MenuItem key={t} value={t}>{typeName(t)}</MenuItem>) })}
              {field('parent_id', 'Reached through', { select: true, helperText: 'Used to find the cause of an outage', children: [<MenuItem key="" value="">Connected directly</MenuItem>, ...devices.filter((d) => d.id !== device?.id).map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)] })}
            </Stack>
            <Stack {...row}>
              {field('vendor', 'Vendor', { helperText: 'Use "cisco" for Cisco CPU and memory' })}
              {field('model', 'Model')}
            </Stack>
            <Stack {...row}>
              {field('community', 'SNMP community', { disabled: locked, required: true })}
              {field('snmp_version', 'SNMP version', { select: true, children: ['1', '2c'].map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>) })}
            </Stack>
            {field('location', 'Location')}
            <FormControlLabel control={<Switch checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />} label="Monitor this device" />
            {save.isError && <Alert severity="error">{save.error.message}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>{device ? 'Save changes' : 'Add device'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
