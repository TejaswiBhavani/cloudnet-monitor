import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, token, type Role, type User } from './api';

interface Session {
  user: User | null;
  loading: boolean;
  live: boolean;
  signIn: (path: '/auth/login' | '/auth/demo' | '/auth/setup', body?: unknown) => Promise<void>;
  signOut: () => void;
  can: (role: Role) => boolean;
}

const rank: Record<Role, number> = { viewer: 1, operator: 2, admin: 3 };
const Context = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(Context);
  if (!session) throw new Error('useSession must be used inside SessionProvider');
  return session;
}

/** Keeps a WebSocket open while signed in and refreshes the page's data when the server says so. */
function useLive(user: User | null): boolean {
  const queries = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!user) return undefined;
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let stopped = false;
    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.onopen = () => socket.send(JSON.stringify({ token: token.get() }));
      socket.onmessage = (event) => {
        const { type } = JSON.parse(event.data) as { type: string };
        if (type === 'ready') {
          attempts = 0;
          setLive(true);
        }
        // Anything might have changed while disconnected, so "ready" refreshes too.
        void queries.invalidateQueries({ queryKey: ['live'] });
      };
      socket.onclose = () => {
        setLive(false);
        if (stopped) return;
        attempts += 1;
        retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempts));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.close();
      setLive(false);
    };
  }, [user, queries]);
  return live;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(token.get()));
  const live = useLive(user);

  const signOut = useCallback(() => {
    token.clear();
    setUser(null);
    queries.clear();
  }, [queries]);

  useEffect(() => {
    window.addEventListener('signed-out', signOut);
    if (token.get()) api.get<User>('/auth/me').then(setUser, () => undefined).finally(() => setLoading(false));
    return () => window.removeEventListener('signed-out', signOut);
  }, [signOut]);

  const value = useMemo<Session>(() => ({
    user, loading, live, signOut,
    signIn: async (path, body) => {
      const result = await api.post<{ token: string; user: User }>(path, body);
      token.set(result.token);
      setUser(result.user);
    },
    can: (role) => Boolean(user && rank[user.role] >= rank[role]),
  }), [user, loading, live, signOut]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
