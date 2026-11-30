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

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

/**
 * Why AUTH_MODE=dev may not run in this production process, or null if it may.
 * It never may, except for the packaged build tried out on a laptop with test data:
 * that needs ALLOW_DEV_AUTH_FOR_LOCAL_DEMO=1, a server that listens on this machine only
 * (HOSTNAME is what the standalone server binds to), and not being a hosted deployment.
 */
function devModeRefusal(): string | null {
  const base = 'AUTH_MODE=dev is not allowed when NODE_ENV=production.';
  if (process.env.ALLOW_DEV_AUTH_FOR_LOCAL_DEMO !== '1') return base;
  if (process.env.VERCEL) return `${base} ALLOW_DEV_AUTH_FOR_LOCAL_DEMO is ignored on a hosted deployment (VERCEL is set).`;
  if (!LOOPBACK.includes((process.env.HOSTNAME ?? '').trim().toLowerCase())) {
    return `${base} ALLOW_DEV_AUTH_FOR_LOCAL_DEMO only counts when the server listens on this machine alone: set HOSTNAME to 127.0.0.1, localhost or ::1.`;
  }
  return null;
}

export function authMode(): 'dev' | 'passkey' {
  const mode = process.env.AUTH_MODE === 'dev' ? 'dev' : 'passkey';
  if (mode === 'dev' && process.env.NODE_ENV === 'production') {
    // A hosted build must never run without sign-in. Checked at start-up (src/instrumentation.ts) and on every request.
    const refusal = devModeRefusal();
    if (refusal) throw new Error(refusal);
  }
  return mode;
}

/**
 * Called once at start-up (src/instrumentation.ts) with the same check that guards every request.
 * Next.js keeps running after a failed start-up hook and answers 500 to everything; stopping the
 * process is plainer, and whatever runs the server sees that it did not start.
 */
export function stopIfNotAllowedToStart(): void {
  try {
    authMode();
  } catch (err) {
    console.error(`Refusing to start: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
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
  const rows = await db.query<User>('select u.id, u.name, u.role from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > $2', [sessionKey(sid), now]);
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
  const production = process.env.NODE_ENV === 'production';
  if (production && !(rpID && origin)) {
    throw new RuleError('NOT_CONFIGURED', 'Sign-in is not set up on this server yet. Whoever runs it needs to set RP_ID and ORIGIN.', 503);
  }
  const found = { rpID: rpID || 'localhost', origin: origin || new URL(req.url).origin };
  if (!siteIsConsistent(found, production)) {
    throw new RuleError('NOT_CONFIGURED', 'Sign-in is set up wrongly on this server. ORIGIN must be the site\'s https address (nothing after the host), and RP_ID its host name or a parent of it.', 503);
  }
  return found;
}

/** A passkey only works when the page's host is the RP ID or under it, and a hosted copy must be on https. */
function siteIsConsistent({ rpID, origin }: Site, production: boolean): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin) return false;
  // Browsers allow passkeys over plain http on localhost only, which is how a production build is tried out on a laptop.
  if (url.protocol !== 'https:' && (url.protocol !== 'http:' || (production && url.hostname !== 'localhost'))) return false;
  const id = rpID.toLowerCase();
  return url.hostname === id || url.hostname.endsWith(`.${id}`);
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

/**
 * What the sessions table holds for a cookie value: its SHA-256, never the value itself.
 * Someone who gets to read the table (a backup, a database console) cannot turn a row into a working cookie.
 */
export const sessionKey = (cookieValue: string) => createHash('sha256').update(cookieValue, 'utf8').digest('base64url');

/** Starts a session for a user and returns the cookie's value. Only its hash is stored. */
export async function startSession(db: Db, userId: string, now: Date): Promise<string> {
  const value = randomToken(32);
  await db.query('insert into sessions (id, user_id, expires_at, created_at) values ($1, $2, $3, $4)', [sessionKey(value), userId, new Date(now.getTime() + SESSION_SECONDS * 1000), now]);
  return value;
}

/** Ends the session named by the request's cookie, if there is one. */
export async function endSession(db: Db, req: Request): Promise<void> {
  const sid = readCookie(req, SESSION_COOKIE);
  if (sid && sid.length <= 200) await db.query('delete from sessions where id = $1', [sessionKey(sid)]);
}
