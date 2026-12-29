import type { Topology as Data } from '../api';
import { Failure, Loading, PageTitle, Panel } from '../components/Basics';
import NetworkMap from '../components/NetworkMap';
import { useLiveData } from '../queries';

export default function Topology() {
  const { data, error, refetch } = useLiveData<Data>('/topology');
  return (
    <>
      <PageTitle title="Network map" note="Devices further right are reached through the ones on their left. When one goes down, everything behind it does too. Select a device to open it." />
      <Panel>{data ? <NetworkMap topology={data} /> : error ? <Failure error={error} retry={refetch} /> : <Loading />}</Panel>
    </>
  );
}
