// Who is making a request. Two modes:
//   passkey (default): a session cookie set after a WebAuthn sign-in. See passkeys.ts.
//   dev: a fixed test user, for local runs with invented data. Refused in production.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from '@/db/adapter';
import { RuleError } from '@/domain/errors';

export type Role = 'admin' | 'editor' | 'viewer';
export const ROLES = ['admin', 'editor', 'viewer'] as const satisfies readonly Role[];
export interface User {
  id: string;
  name: string;
  role: Role;
}

export const SESSION_COOKIE = 'ct_session';
export const SESSION_DAYS = 30;
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;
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
    if (k !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

export async function authenticate(req: Request, db: Db, now = new Date()): Promise<User | null> {
  if (authMode() === 'dev') return DEV_USER;
  const sid = readCookie(req, SESSION_COOKIE);
  if (!sid || sid.length > 200) return null;
  const rows = await db.query<User>('select u.id, u.name, u.role from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > $2', [sid, now]);
  return rows[0] ?? null;
}

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };
export const allows = (user: User, needed: Role) => RANK[user.role] >= RANK[needed];

// ---------- secrets ----------

/** A random value nobody can guess, safe to put in a URL or a cookie. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Compares two secrets without the time taken giving away how much of them matched. */
export function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
  return timingSafeEqual(digest(a), digest(b));
}

// ---------- where the site lives ----------

export interface Site {
  /** The host name passkeys are bound to. */
  rpID: string;
  /** The full origin the browser must be on. */
  origin: string;
}

/**
 * RP_ID and ORIGIN decide which site a passkey belongs to. A hosted copy must be
 * told; guessing from the request there would let a forwarded Host header choose.
 * Outside production, anything not set falls back to localhost and the request's own origin.
 */
export function site(req: Request): Site {
  const rpID = process.env.RP_ID?.trim() || '';
  const origin = (process.env.ORIGIN?.trim() || '').replace(/\/+$/, '');
  if (rpID && origin) return { rpID, origin };
  if (process.env.NODE_ENV === 'production') {
    throw new RuleError('NOT_CONFIGURED', 'Sign-in is not set up on this server yet. Whoever runs it needs to set RP_ID and ORIGIN.', 503);
  }
  return { rpID: rpID || 'localhost', origin: origin || new URL(req.url).origin };
}

/** Cookies are marked Secure whenever the site is served over https. */
export function secureCookies(req: Request): boolean {
  return (process.env.ORIGIN?.trim() || req.url).startsWith('https:');
}

// ---------- sessions ----------

export function sessionCookie(sessionId: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

/** Removes sessions and sign-in challenges that have run out. Cheap, so it runs alongside other sign-in work. */
export async function sweepExpired(db: Db, now: Date): Promise<void> {
  await db.query('delete from sessions where expires_at <= $1', [now]);
  await db.query('delete from auth_challenges where expires_at <= $1', [now]);
}

/** Starts a session for a user and returns its id, which is the cookie's value. */
export async function startSession(db: Db, userId: string, now: Date): Promise<string> {
  const id = randomToken(32);
  await db.query('insert into sessions (id, user_id, expires_at, created_at) values ($1, $2, $3, $4)', [id, userId, new Date(now.getTime() + SESSION_SECONDS * 1000), now]);
  return id;
}

/** Ends the session named by the request's cookie, if there is one. */
export async function endSession(db: Db, req: Request): Promise<void> {
  const sid = readCookie(req, SESSION_COOKIE);
  if (sid && sid.length <= 200) await db.query('delete from sessions where id = $1', [sid]);
}
