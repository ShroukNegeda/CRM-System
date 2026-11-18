import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { get, post, refreshSession, setAccessToken } from './api';

export interface Me {
  id: string; email: string; fullName: string; presence: string; permissions: string[];
  role: { id: string; name: string }; department: { id: string; type: string; name: string }; team: { id: string; name: string } | null; isTeamLeader: boolean;
  scopes: Record<string, string>;
}
interface AuthCtx { me: Me | null; loading: boolean; login: (e: string, p: string) => Promise<void>; logout: () => Promise<void>; can: (...keys: string[]) => boolean; reload: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => { setMe((await get<Me>('/auth/me')).data); }, []);
  useEffect(() => {
    (async () => { try { if (await refreshSession()) await reload(); } finally { setLoading(false); } })();
    const onExpired = () => { setAccessToken(null); setMe(null); };
    window.addEventListener('session-expired', onExpired);
    return () => window.removeEventListener('session-expired', onExpired);
  }, [reload]);
  const value = useMemo<AuthCtx>(() => ({
    me, loading, reload,
    login: async (email, password) => { const r = await post<{ accessToken: string; user: Me }>('/auth/login', { email, password }); setAccessToken(r.data.accessToken); setMe(r.data.user); },
    logout: async () => { await post('/auth/logout').catch(() => {}); setAccessToken(null); setMe(null); },
    can: (...keys) => !!me && keys.some((k) => me.permissions.includes(k)),
  }), [me, loading, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
