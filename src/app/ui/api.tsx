'use client';
// Browser-side access to the JSON API, shared board data that refreshes itself,
// and (from ./toasts) toasts. Screens use these; they never talk to the database directly.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Board } from '@/domain/board';
import { ToastProvider, useToast } from './toasts';

export type { Board };
export type BoardChange = Board['changes'][number];
export type BoardOpening = Board['openings'][number];
export type BoardCalling = Board['callings'][number];
export type BoardPerson = Board['people'][number];
export type Leader = Board['leaders'][number];
export interface SessionUser {
  id: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Calls the API. Throws ApiError with a message written to be shown to people. */
export async function api<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError('OFFLINE', 'Could not reach the server. Check your connection and try again.', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/sign-in')) window.location.assign('/sign-in');
    throw new ApiError(data?.error?.code ?? 'ERROR', data?.error?.message ?? 'Something went wrong.', res.status);
  }
  return data as T;
}

export { useToast };

// ---------- board data ----------
interface BoardState {
  board: Board | null;
  user: SessionUser | null;
  /** true for viewers: hide or disable anything that changes data */
  readOnly: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  /** Runs an action, refreshes the board, and shows any refusal or warning. Returns true when it worked. */
  act: (fn: () => Promise<any>, done?: string) => Promise<boolean>;
}
const BoardContext = createContext<BoardState>({ board: null, user: null, readOnly: true, loading: true, refresh: async () => {}, act: async () => false });
export const useBoard = () => useContext(BoardContext);

const POLL_MS = 4000;

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <BoardProvider>{children}</BoardProvider>
    </ToastProvider>
  );
}

function BoardProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [board, setBoard] = useState<Board | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const version = useRef(-1);

  const refresh = useCallback(async () => {
    const b = await api<Board>('GET', 'board');
    version.current = b.version;
    setBoard(b);
  }, []);

  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        const s = await api<{ user: SessionUser }>('GET', 'session');
        if (stop) return;
        setUser(s.user);
        await refresh();
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) toast.fail(err);
      } finally {
        if (!stop) setLoading(false);
      }
    })();
    // Other people's changes arrive by a cheap version check.
    const timer = setInterval(async () => {
      if (document.hidden || version.current < 0) return;
      try {
        const v = await api<{ version: number }>('GET', 'version');
        if (v.version !== version.current) await refresh();
      } catch {
        /* the next tick tries again */
      }
    }, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [refresh, toast]);

  const act = useCallback(
    async (fn: () => Promise<any>, done?: string) => {
      try {
        const out = await fn();
        await refresh();
        for (const w of (out?.warnings as string[] | undefined) ?? []) toast.say(`Check: ${w}`);
        if (done) toast.say(done);
        return true;
      } catch (err) {
        toast.fail(err);
        return false;
      }
    },
    [refresh, toast],
  );

  const state = useMemo<BoardState>(() => ({ board, user, readOnly: !user || user.role === 'viewer', loading, refresh, act }), [board, user, loading, refresh, act]);
  return <BoardContext.Provider value={state}>{children}</BoardContext.Provider>;
}
