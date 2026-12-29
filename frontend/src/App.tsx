import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Loading } from './components/Basics';
import Shell from './components/Shell';
import Login from './pages/Login';
import { useSession } from './session';

const Overview = lazy(() => import('./pages/Overview'));
const Devices = lazy(() => import('./pages/Devices'));
const DeviceDetail = lazy(() => import('./pages/DeviceDetail'));
const Metrics = lazy(() => import('./pages/Metrics'));
const Topology = lazy(() => import('./pages/Topology'));
const Alerts = lazy(() => import('./pages/Alerts'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));
const NotFound = lazy(() => import('./pages/NotFound'));

export default function App() {
  const { user, loading } = useSession();
  if (loading) return <Loading />;
  // The address stays the same while signing in, so a shared link still opens the right page afterwards.
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overview />} />
        <Route path="devices" element={<Devices />} />
        <Route path="devices/:id" element={<DeviceDetail />} />
        <Route path="map" element={<Topology />} />
        <Route path="metrics" element={<Metrics />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="reports" element={<Reports />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
