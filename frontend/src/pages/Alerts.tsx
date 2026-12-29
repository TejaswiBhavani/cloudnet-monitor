import { useState } from 'react';
import { Tab, Tabs } from '@mui/material';
import type { AlertItem } from '../api';
import AlertList from '../components/AlertList';
import { Empty, Failure, Loading, PageTitle, Panel } from '../components/Basics';
import { useLiveData } from '../queries';
import Rules from './Rules';

function List({ status }: { status: 'open' | 'resolved' }) {
  const { data, error, refetch } = useLiveData<AlertItem[]>(`/alerts?status=${status}`);
  if (!data) return error ? <Failure error={error} retry={refetch} /> : <Loading />;
  if (!data.length) return <Panel><Empty title={status === 'open' ? 'No open alerts' : 'Nothing resolved yet'}>{status === 'open' ? 'Every device answers and every reading is within its limits.' : 'Alerts move here when the problem goes away.'}</Empty></Panel>;
  return <Panel><AlertList alerts={data} /></Panel>;
}

export default function Alerts() {
  const [tab, setTab] = useState<'open' | 'resolved' | 'rules'>('open');
  return (
    <>
      <PageTitle title="Alerts" note="Alerts open and close by themselves. Acknowledge one to show that someone is on it." />
      <Tabs value={tab} onChange={(_, next) => setTab(next)} sx={{ mb: 2.5 }}>
        <Tab value="open" label="Open" /><Tab value="resolved" label="Resolved" /><Tab value="rules" label="Rules" />
      </Tabs>
      {tab === 'rules' ? <Rules /> : <List key={tab} status={tab} />}
    </>
  );
}
