import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { api, SESSION_EXPIRED_MESSAGE } from '@/api/client';
import { logout as apiLogout } from '@/api/hooks/auth';
import { persister } from '@/api/queryClient';
import { forgetPreviousInstallSession, wipeLocalAccountData } from '@/lib/localData';
import { forgetQuickImports } from '@/state/quickImport';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

interface SessionContextValue {
  status: SessionStatus;
  /** Set when the session ended because the API rejected the refresh token. */
  expiredNotice: string | null;
  dismissExpiredNotice: () => void;
  signOut: () => Promise<void>;
  /** Wipe local state after the account was deleted server-side. */
  forgetDevice: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  status: 'loading',
  expiredNotice: null,
  dismissExpiredNotice: () => {},
  signOut: async () => {},
  forgetDevice: async () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);

  // Everything the account left on the phone goes when its session ends (sign-out, expiry, deletion).
  const wipeCache = useCallback(() => {
    qc.clear();
    Promise.resolve(persister.removeClient()).catch(() => {});
    forgetQuickImports();
    void wipeLocalAccountData();
  }, [qc]);

  useEffect(() => {
    let mounted = true;
    forgetPreviousInstallSession(
      () => api.hasSession(),
      () => api.clearSession('logout'),
    )
      .then(() => api.hasSession())
      .then((signedIn) => mounted && setStatus(signedIn ? 'signedIn' : 'signedOut'))
      .catch(() => mounted && setStatus('signedOut'));
    const off = api.onSessionChange((event) => {
      if (event === 'started') {
        setExpiredNotice(null);
        setStatus('signedIn');
        return;
      }
      if (event === 'expired') setExpiredNotice(SESSION_EXPIRED_MESSAGE);
      wipeCache();
      setStatus('signedOut');
    });
    return () => {
      mounted = false;
      off();
    };
  }, [wipeCache]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      expiredNotice,
      dismissExpiredNotice: () => setExpiredNotice(null),
      signOut: () => apiLogout(wipeCache),
      forgetDevice: async () => {
        wipeCache();
        await api.clearSession('logout');
      },
    }),
    [status, expiredNotice, wipeCache],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}
