import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api, type Meta } from './api';

/** Data that the server announces changes to. The slow interval is a safety net if the live connection drops. */
export function useLiveData<T>(path: string, enabled = true): UseQueryResult<T> {
  return useQuery({ queryKey: ['live', path], queryFn: () => api.get<T>(path), refetchInterval: 60000, placeholderData: keepPreviousData, enabled });
}

export const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/meta'), staleTime: Infinity });
