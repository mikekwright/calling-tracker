// Who is making a request. Two modes:
//   passkey (default): a session cookie set after a WebAuthn sign-in. See passkeys.ts.
//   dev: a fixed test user, for local runs with invented data. Refused in production.
import type { Db } from '@/db/adapter';

export type Role = 'admin' | 'editor' | 'viewer';
export interface User {
  id: string;
  name: string;
  role: Role;
}

export const SESSION_COOKIE = 'ct_session';
const DEV_USER: User = { id: 'dev', name: 'Local tester', role: 'admin' };

export function authMode(): 'dev' | 'passkey' {
  const mode = process.env.AUTH_MODE === 'dev' ? 'dev' : 'passkey';
  if (mode === 'dev' && process.env.NODE_ENV === 'production' && process.env.ALLOW_DEV_AUTH_FOR_LOCAL_DEMO !== '1') {
    // A hosted build must never run without sign-in. The override exists only so the
    // packaged build can be run on a laptop with test data (see flake.nix).
    throw new Error('AUTH_MODE=dev is not allowed when NODE_ENV=production.');
  }
  return mode;
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function authenticate(req: Request, db: Db, now = new Date()): Promise<User | null> {
  if (authMode() === 'dev') return DEV_USER;
  const sid = readCookie(req, SESSION_COOKIE);
  if (!sid) return null;
  const rows = await db.query<User>('select u.id, u.name, u.role from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > $2', [sid, now]);
  return rows[0] ?? null;
}

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };
export const allows = (user: User, needed: Role) => RANK[user.role] >= RANK[needed];
