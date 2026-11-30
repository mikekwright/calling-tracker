// Sign-in with passkeys (WebAuthn), and who may sign in.
//
//   - The first person registers with the server's SETUP_CODE and becomes the admin.
//     The code stops working the moment anyone exists.
//   - Everyone after that registers with a one-time invite an admin made for them.
//   - Signing in needs no name: the passkey itself says who it belongs to.
//
// Every ceremony is two requests. The first stores a random challenge here and
// returns its id; the second hands the id back with the authenticator's answer.
// A challenge works once, for five minutes, whether or not the answer was good.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import type { Db } from '@/db/adapter';
import { RuleError, notFound } from '@/domain/errors';
// Types only: api.ts imports this file, so importing a value back would be a cycle.
import type { Call, Route } from './api';
import { ROLES, authMode, clearedSessionCookie, endSession, randomToken, sameSecret, secureCookies, sessionCookie, site, startSession, sweepExpired, type Role, type User } from './auth';

const RP_NAME = 'Calling Tracker';
const CHALLENGE_MS = 5 * 60 * 1000;
const INVITE_DAYS = 7;
const INVITE_MS = INVITE_DAYS * 24 * 60 * 60 * 1000;
/** The credentials.counter column is a 32-bit signed integer. */
const MAX_COUNTER = 2147483647;

// Messages are for the person at the screen. They say what to do next and never
// which part of a code, challenge or signature was wrong.
const badCode = () => new RuleError('CODE', 'That code is not valid or has been used.', 403);
const ranOut = () => new RuleError('EXPIRED', 'That took too long, or was already used. Start again.', 400);
const notVerified = () => new RuleError('PASSKEY', 'That passkey could not be checked. Try again.', 400);
const notRecognised = () => new RuleError('PASSKEY', 'That passkey is not recognised here. Try again, or ask an admin for a new invite.', 400);
const lastAdmin = () => new RuleError('LAST_ADMIN', 'There has to be at least one admin. Make someone else an admin first.');

/** Sets headers on the response. Loaded late because api.ts is the module that loads this one. */
async function reply(data: unknown, headers: Record<string, string>) {
  const { Reply } = await import('./api');
  return new Reply(data, headers);
}

function needPasskeyMode() {
  if (authMode() !== 'passkey') throw new RuleError('DEV_MODE', 'This copy runs with a test user, so there is nothing to sign in to.', 400);
}

const cleanName = (name: string) =>
  name
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

const anyUsers = async (db: Db) => (await db.query('select 1 from users limit 1')).length > 0;
/** Nothing slows down guessing, so a setup code too short to resist it does not count as one. */
export const SETUP_CODE_MIN = 12;
const setupCode = () => {
  const code = process.env.SETUP_CODE?.trim() ?? '';
  return code.length >= SETUP_CODE_MIN ? code : '';
};

// ---------- challenges ----------

type Pending =
  | { via: 'setup'; userId: string; name: string; role: 'admin' }
  | { via: 'invite'; userId: string; name: string; role: Role; invite: string };

async function keepChallenge(db: Db, now: Date, kind: 'register' | 'login', challenge: string, data: Pending | null): Promise<string> {
  await sweepExpired(db, now);
  const id = randomToken(32);
  await db.query('insert into auth_challenges (id, challenge, kind, data, expires_at) values ($1, $2, $3, $4, $5)', [id, challenge, kind, data ? JSON.stringify(data) : '', new Date(now.getTime() + CHALLENGE_MS)]);
  return id;
}

/** Removes the challenge as it reads it, so a second attempt with the same id finds nothing. */
async function takeChallenge(db: Db, now: Date, kind: 'register' | 'login', id: string): Promise<{ challenge: string; data: string }> {
  const rows = await db.query<{ challenge: string; data: string; expires_at: Date | string }>('delete from auth_challenges where id = $1 and kind = $2 returning challenge, data, expires_at', [id, kind]);
  const row = rows[0];
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) throw ranOut();
  return row;
}

// ---------- what a code allows ----------

/** A setup code (only while nobody exists) or an unused, unexpired invite. Otherwise null. */
async function grantFor(db: Db, code: string, now: Date): Promise<{ via: 'setup'; role: 'admin'; name: '' } | { via: 'invite'; role: Role; name: string; invite: string } | null> {
  const expected = setupCode();
  const setupMatches = sameSecret(expected, code) && expected !== '';
  const open = await db.query<{ code: string; name: string; role: Role }>('select code, name, role from invites where used_at is null and expires_at > $1', [now]);
  let invite: (typeof open)[number] | null = null;
  // Every open invite is compared, match or not, so timing says nothing about a guess.
  for (const row of open) if (sameSecret(row.code, code)) invite = row;
  if (setupMatches && !(await anyUsers(db))) return { via: 'setup', role: 'admin', name: '' };
  return invite ? { via: 'invite', role: invite.role, name: invite.name, invite: invite.code } : null;
}

// ---------- request shapes ----------

const token = z.string().min(1).max(200);
const encoded = z.string().min(1).max(20000);
const registrationAnswer = z.looseObject({ id: z.string().min(1).max(2000), rawId: z.string().min(1).max(2000), type: z.literal('public-key'), response: z.looseObject({ clientDataJSON: encoded, attestationObject: encoded }) });
const signInAnswer = z.looseObject({
  id: z.string().min(1).max(2000),
  rawId: z.string().min(1).max(2000),
  type: z.literal('public-key'),
  response: z.looseObject({ clientDataJSON: encoded, authenticatorData: encoded, signature: encoded, userHandle: z.string().max(2000).nullish() }),
});
const role = z.enum(ROLES);

interface UserRow {
  id: string;
  name: string;
  role: Role;
}

/** Runs fn with the users table held, so two requests cannot both decide they may act on the last admin (or be the first user). */
async function holdingUsers<T>(db: Db, fn: (t: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.query('lock table users in share row exclusive mode');
    return fn(t);
  });
}

async function refuseIfLastAdmin(t: Db, target: UserRow) {
  if (target.role !== 'admin') return;
  const admins = await t.query("select id from users where role = 'admin'");
  if (admins.length <= 1) throw lastAdmin();
}

async function signedIn(c: Call, db: Db, user: User) {
  // A new sign-in replaces whatever session this browser had.
  await endSession(db, c.req);
  const sessionId = await startSession(db, user.id, c.ctx.now);
  return reply({ user }, { 'set-cookie': sessionCookie(sessionId, secureCookies(c.req)) });
}

export const authRoutes: Route[] = [
  [
    'GET',
    'auth/state',
    'public',
    async (c) => {
      const mode = authMode();
      const hasUsers = await anyUsers(c.db);
      return { authMode: mode, hasUsers, canSetup: mode === 'passkey' && !hasUsers && setupCode() !== '' };
    },
  ],

  // ----- registering a passkey -----
  [
    'POST',
    'auth/register/options',
    'public',
    async (c) => {
      needPasskeyMode();
      const { rpID } = site(c.req);
      const input = await c.body(z.object({ name: z.string().max(200).optional(), code: z.string().min(1).max(500) }));
      const grant = await grantFor(c.db, input.code.trim(), c.ctx.now);
      if (!grant) throw badCode();
      // The first admin names themselves. An invited person gets the name the admin wrote: it is the
      // name their changes are recorded under, so it is not theirs to choose (or to borrow from someone else).
      const name = grant.via === 'setup' ? cleanName(input.name ?? '') : cleanName(grant.name);
      if (!name) throw new RuleError('NAME', 'Enter your name.', 400);
      const userId = randomToken(16);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID,
        userName: name,
        userDisplayName: name,
        // What the passkey hands back at sign-in. Random, so it says nothing about the person.
        userID: new TextEncoder().encode(userId),
        attestationType: 'none',
        // A passkey that can be found without a user name, unlocked by the person (PIN, fingerprint, face).
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        timeout: CHALLENGE_MS,
      });
      const pending: Pending = grant.via === 'setup' ? { via: 'setup', userId, name, role: 'admin' } : { via: 'invite', userId, name, role: grant.role, invite: grant.invite };
      const challengeId = await keepChallenge(c.db, c.ctx.now, 'register', options.challenge, pending);
      return { challengeId, options };
    },
  ],
  [
    'POST',
    'auth/register/verify',
    'public',
    async (c) => {
      needPasskeyMode();
      const { rpID, origin } = site(c.req);
      const input = await c.body(z.object({ challengeId: token, response: registrationAnswer }));
      const taken = await takeChallenge(c.db, c.ctx.now, 'register', input.challengeId);
      const pending = JSON.parse(taken.data) as Pending;
      let checked: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
      try {
        checked = await verifyRegistrationResponse({
          response: input.response as unknown as RegistrationResponseJSON,
          expectedChallenge: taken.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        // The library's messages can quote the challenge, so they are not logged or passed on.
        throw notVerified();
      }
      if (!checked.verified) throw notVerified();
      const { credential } = checked.registrationInfo;
      const user: User = { id: pending.userId, name: pending.name, role: pending.role };

      const create = async (t: Db) => {
        if ((await t.query('select 1 from credentials where id = $1', [credential.id])).length) throw notVerified();
        await t.query('insert into users (id, name, role, created_at) values ($1, $2, $3, $4)', [user.id, user.name, user.role, c.ctx.now]);
        await t.query('insert into credentials (id, user_id, public_key, counter, transports, created_at) values ($1, $2, $3, $4, $5, $6)', [
          credential.id,
          user.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          Math.min(credential.counter, MAX_COUNTER),
          (credential.transports ?? []).join(','),
          c.ctx.now,
        ]);
        return signedIn(c, t, user);
      };
      if (pending.via === 'setup') {
        // The code was right when the challenge was made; it only still counts if nobody has registered since.
        return holdingUsers(c.db, async (t) => {
          if (await anyUsers(t)) throw badCode();
          return create(t);
        });
      }
      return c.db.tx(async (t) => {
        // One statement claims the invite, so it cannot be used twice even by two requests at once.
        const claimed = await t.query('update invites set used_at = $1 where code = $2 and used_at is null and expires_at > $1 returning code', [c.ctx.now, pending.invite]);
        if (!claimed.length) throw badCode();
        return create(t);
      });
    },
  ],

  // ----- signing in -----
  [
    'POST',
    'auth/login/options',
    'public',
    async (c) => {
      needPasskeyMode();
      const { rpID } = site(c.req);
      // No list of allowed passkeys: the browser offers whichever ones it holds for this site.
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: CHALLENGE_MS });
      const challengeId = await keepChallenge(c.db, c.ctx.now, 'login', options.challenge, null);
      return { challengeId, options };
    },
  ],
  [
    'POST',
    'auth/login/verify',
    'public',
    async (c) => {
      needPasskeyMode();
      const { rpID, origin } = site(c.req);
      const input = await c.body(z.object({ challengeId: token, response: signInAnswer }));
      const taken = await takeChallenge(c.db, c.ctx.now, 'login', input.challengeId);
      const rows = await c.db.query<{ id: string; user_id: string; public_key: string; counter: number; transports: string; name: string; role: Role }>(
        'select c.id, c.user_id, c.public_key, c.counter, c.transports, u.name, u.role from credentials c join users u on u.id = c.user_id where c.id = $1',
        [input.response.id],
      );
      const stored = rows[0];
      if (!stored) throw notRecognised();
      // A passkey names the account it was made for; it must be the one we hold it under.
      const handle = input.response.response.userHandle;
      if (handle && Buffer.from(handle, 'base64url').toString('utf8') !== stored.user_id) throw notRecognised();
      let checked: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        checked = await verifyAuthenticationResponse({
          response: input.response as unknown as AuthenticationResponseJSON,
          expectedChallenge: taken.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          credential: { id: stored.id, publicKey: new Uint8Array(Buffer.from(stored.public_key, 'base64url')), counter: Number(stored.counter), transports: stored.transports ? stored.transports.split(',') : undefined },
          requireUserVerification: true,
        });
      } catch {
        throw notVerified();
      }
      if (!checked.verified) throw notVerified();
      await c.db.query('update credentials set counter = $1 where id = $2', [Math.min(checked.authenticationInfo.newCounter, MAX_COUNTER), stored.id]);
      return signedIn(c, c.db, { id: stored.user_id, name: stored.name, role: stored.role });
    },
  ],
  [
    'POST',
    'auth/logout',
    'viewer',
    async (c) => {
      await endSession(c.db, c.req);
      return reply({ ok: true }, { 'set-cookie': clearedSessionCookie(secureCookies(c.req)) });
    },
  ],

  // ----- invites -----
  [
    'GET',
    'auth/invites',
    'admin',
    async (c) => {
      const rows = await c.db.query<{ code: string; name: string; role: Role; created_by: string; expires_at: Date | string }>('select code, name, role, created_by, expires_at from invites where used_at is null order by expires_at desc, name');
      return rows.map((r) => ({ code: r.code, name: r.name, role: r.role, createdBy: r.created_by, expiresAt: new Date(r.expires_at).toISOString(), expired: new Date(r.expires_at).getTime() <= c.ctx.now.getTime() }));
    },
  ],
  [
    'POST',
    'auth/invites',
    'admin',
    async (c) => {
      const input = await c.body(z.object({ name: z.string().max(200), role }));
      const name = cleanName(input.name);
      if (!name) throw new RuleError('NAME', 'Enter the name of the person you are inviting.', 400);
      const code = randomToken(24);
      const expiresAt = new Date(c.ctx.now.getTime() + INVITE_MS);
      await c.db.query('insert into invites (code, name, role, created_by, expires_at) values ($1, $2, $3, $4, $5)', [code, name, input.role, c.user.name, expiresAt]);
      return { code, name, role: input.role, createdBy: c.user.name, expiresAt: expiresAt.toISOString(), expired: false };
    },
  ],
  [
    'DELETE',
    'auth/invites/:code',
    'admin',
    async (c) => {
      const gone = await c.db.query('delete from invites where code = $1 and used_at is null returning code', [c.params.code]);
      if (!gone.length) throw notFound('That invite');
      return { ok: true };
    },
  ],

  // ----- people who can sign in -----
  [
    'GET',
    'auth/users',
    'admin',
    async (c) => {
      const rows = await c.db.query<UserRow & { created_at: Date | string; passkeys: number }>(
        'select u.id, u.name, u.role, u.created_at, (select count(*)::int from credentials k where k.user_id = u.id) as passkeys from users u order by u.created_at, u.name',
      );
      return rows.map((r) => ({ id: r.id, name: r.name, role: r.role, createdAt: new Date(r.created_at).toISOString(), passkeys: Number(r.passkeys), you: r.id === c.user.id }));
    },
  ],
  [
    'PATCH',
    'auth/users/:id',
    'admin',
    async (c) => {
      const input = await c.body(z.object({ role }));
      return holdingUsers(c.db, async (t) => {
        const target = (await t.query<UserRow>('select id, name, role from users where id = $1', [c.params.id]))[0];
        if (!target) throw notFound('That person');
        if (input.role !== 'admin') await refuseIfLastAdmin(t, target);
        await t.query('update users set role = $1 where id = $2', [input.role, target.id]);
        return { id: target.id, name: target.name, role: input.role };
      });
    },
  ],
  [
    'DELETE',
    'auth/users/:id',
    'admin',
    async (c) =>
      holdingUsers(c.db, async (t) => {
        const target = (await t.query<UserRow>('select id, name, role from users where id = $1', [c.params.id]))[0];
        if (!target) throw notFound('That person');
        await refuseIfLastAdmin(t, target);
        // Their passkeys and sessions go with them.
        await t.query('delete from users where id = $1', [target.id]);
        return { ok: true };
      }),
  ],
];
