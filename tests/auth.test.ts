// Sign-in, sessions, invites and roles, driven through handle() like the pages do.
//
// There is no browser here. The passkey is a small software authenticator (below)
// that builds the same bytes a real one sends, so the server's own checks run for
// real: challenge, origin, site, user verification, signature and use counter.
// A real browser and authenticator are exercised by e2e/passkey.mjs.
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/adapter';
import { handle } from '@/server/api';
import { SESSION_COOKIE, authMode, readCookie, sameSecret, sessionCookie, sessionKey } from '@/server/auth';
import { authRoutes } from '@/server/passkeys';
import { freshDb, tinyWard } from './helpers';

const SETUP = 'test-setup-code';
const DAY = 24 * 60 * 60 * 1000;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

let db: Db;

interface Result {
  status: number;
  data: any;
  /** The Set-Cookie header, if the response set one. */
  setCookie: string | null;
  /** `name=value` from that header, ready to send back. */
  cookie: string;
}
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Result> {
  const res = await handle(
    new Request(`http://localhost/api/${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }),
    path.split('?')[0].split('/'),
    db,
  );
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, data: (await res.json()) as any, setCookie, cookie: setCookie?.split(';')[0] ?? '' };
}

/** A person and a session written straight to the database. Returns the cookie header to send. */
async function seedUser(name: string, role: 'admin' | 'editor' | 'viewer', expiresInMs = DAY) {
  const id = `u-${randomBytes(6).toString('hex')}`;
  const session = randomBytes(32).toString('base64url');
  await db.query('insert into users (id, name, role) values ($1, $2, $3)', [id, name, role]);
  // The table holds the hash of the cookie's value, as startSession writes it.
  await db.query('insert into sessions (id, user_id, expires_at) values ($1, $2, $3)', [sessionKey(session), id, new Date(Date.now() + expiresInMs)]);
  return { id, session: sessionKey(session), cookie: { cookie: `${SESSION_COOKIE}=${session}` } };
}

// ---------- a software passkey ----------

const UP = 0x01; // the person was present
const UV = 0x04; // the person was verified (PIN, fingerprint, face)
const AT = 0x40; // a new credential is attached

interface Twist {
  /** Leave out the "person was verified" flag. */
  noUserVerification?: boolean;
  /** Answer as if the page were on another origin. */
  origin?: string;
  /** Answer a different challenge from the one given. */
  challenge?: string;
  /** Spoil the signature. */
  badSignature?: boolean;
}

class Passkey {
  readonly id = b64(randomBytes(16));
  private keys: { publicKey: KeyObject; privateKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  counter = 0;
  userHandle = '';

  constructor(
    private rpID = 'localhost',
    private origin = 'http://localhost',
  ) {}

  private clientData(type: string, challenge: string, twist: Twist) {
    return Buffer.from(JSON.stringify({ type, challenge: twist.challenge ?? challenge, origin: twist.origin ?? this.origin, crossOrigin: false }));
  }

  private authData(flags: number, attested?: Buffer) {
    const head = Buffer.alloc(37);
    createHash('sha256').update(this.rpID).digest().copy(head, 0);
    head[32] = flags;
    head.writeUInt32BE(this.counter, 33);
    return attested ? Buffer.concat([head, attested]) : head;
  }

  /** What navigator.credentials.create() would return for these options. */
  create(options: any, twist: Twist = {}) {
    this.userHandle = options.user.id;
    const jwk = this.keys.publicKey.export({ format: 'jwk' });
    const coseKey = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // key type: elliptic curve
        [3, -7], // algorithm: ES256
        [-1, 1], // curve: P-256
        [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))],
        [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))],
      ]),
    );
    const rawId = Buffer.from(this.id, 'base64url');
    const length = Buffer.alloc(2);
    length.writeUInt16BE(rawId.length);
    const authData = this.authData(UP | AT | (twist.noUserVerification ? 0 : UV), Buffer.concat([Buffer.alloc(16), length, rawId, Buffer.from(coseKey)]));
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, string>>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, string>()],
        ['authData', new Uint8Array(authData)],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, twist)), attestationObject: b64(attestationObject), transports: ['internal'] },
    };
  }

  /** What navigator.credentials.get() would return for these options. */
  get(options: any, twist: Twist = {}) {
    const clientData = this.clientData('webauthn.get', options.challenge, twist);
    const authData = this.authData(UP | (twist.noUserVerification ? 0 : UV));
    const signature = createSign('SHA256')
      .update(Buffer.concat([authData, createHash('sha256').update(clientData).digest()]))
      .sign(this.keys.privateKey);
    if (twist.badSignature) signature[signature.length - 1] ^= 0xff;
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: this.userHandle },
    };
  }
}

async function register(passkey: Passkey, name: string, code: string, twist: Twist = {}): Promise<Result> {
  const start = await call('POST', 'auth/register/options', { name, code });
  if (start.status !== 200) return start;
  return call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: passkey.create(start.data.options, twist) });
}

async function signIn(passkey: Passkey, twist: Twist = {}, headers: Record<string, string> = {}): Promise<Result> {
  const start = await call('POST', 'auth/login/options');
  if (start.status !== 200) return start;
  return call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: passkey.get(start.data.options, twist) }, headers);
}

const count = async (table: string) => Number((await db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n);

beforeEach(() => {
  vi.stubEnv('AUTH_MODE', 'passkey');
  vi.stubEnv('SETUP_CODE', SETUP);
  // Whatever the machine running the tests has set must not leak in.
  vi.stubEnv('RP_ID', '');
  vi.stubEnv('ORIGIN', '');
  vi.stubEnv('ALLOW_DEV_AUTH_FOR_LOCAL_DEMO', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

// ---------- every route, read from the router itself ----------

/** Every route's method, pattern and role: the API's own list is read from its source, the sign-in routes from their export. */
function allRoutes(): { method: string; pattern: string; role: string }[] {
  const source = readFileSync(new URL('../src/server/api.ts', import.meta.url), 'utf8');
  const listed = [...source.matchAll(/\[\s*'(GET|POST|PATCH|DELETE)',\s*'([^']+)',\s*'(public|viewer|editor|admin)',/g)].map((m) => ({ method: m[1], pattern: m[2], role: m[3] }));
  // If the router is ever written differently this must fail loudly, not pass on an empty list.
  expect(listed.length).toBeGreaterThanOrEqual(32);
  expect(source).toContain('...authRoutes');
  return [...listed, ...authRoutes.map(([method, pattern, role]) => ({ method, pattern, role }))];
}
const pathOf = (pattern: string) => pattern.replace(/:\w+/g, 'x');

describe('with no session', () => {
  beforeAll(async () => {
    db = await freshDb();
  });

  it('answers only the health check and the sign-in steps', () => {
    const open = allRoutes()
      .filter((r) => r.role === 'public')
      .map((r) => `${r.method} ${r.pattern}`)
      .sort();
    expect(open).toEqual(['GET auth/state', 'GET health', 'POST auth/login/options', 'POST auth/login/verify', 'POST auth/register/options', 'POST auth/register/verify']);
  });

  it('refuses every other route with 401', async () => {
    const closed = allRoutes().filter((r) => r.role !== 'public');
    expect(closed.length).toBeGreaterThan(35);
    for (const r of closed) {
      const res = await call(r.method, pathOf(r.pattern), r.method === 'GET' ? undefined : {});
      expect(res.status, `${r.method} ${r.pattern}`).toBe(401);
      expect(res.data.error.code).toBe('SIGN_IN');
    }
  });

  it('refuses a made-up or malformed cookie', async () => {
    expect((await call('GET', 'board', undefined, { cookie: `${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}` })).status).toBe(401);
    expect((await call('GET', 'board', undefined, { cookie: `${SESSION_COOKIE}=%E0%A4%A` })).status).toBe(401);
    expect((await call('GET', 'board', undefined, { cookie: `${SESSION_COOKIE}=` })).status).toBe(401);
  });
});

describe('sessions and roles', () => {
  let admin: Awaited<ReturnType<typeof seedUser>>;
  let editor: Awaited<ReturnType<typeof seedUser>>;
  let viewer: Awaited<ReturnType<typeof seedUser>>;

  beforeAll(async () => {
    db = await freshDb();
    await tinyWard(db);
    admin = await seedUser('Ada Admin', 'admin');
    editor = await seedUser('Eddie Editor', 'editor');
    viewer = await seedUser('Vera Viewer', 'viewer');
  });

  it('knows who is asking from a session row and its cookie', async () => {
    const res = await call('GET', 'session', undefined, editor.cookie);
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ user: { id: editor.id, name: 'Eddie Editor', role: 'editor' }, authMode: 'passkey' });
  });

  it('does not accept a session that has run out', async () => {
    const stale = await seedUser('Olive Old', 'admin', -1000);
    expect((await call('GET', 'board', undefined, stale.cookie)).status).toBe(401);
  });

  it('stops working the moment the session row is gone', async () => {
    const gone = await seedUser('Gil Gone', 'editor');
    expect((await call('GET', 'board', undefined, gone.cookie)).status).toBe(200);
    await db.query('delete from sessions where id = $1', [gone.session]);
    expect((await call('GET', 'board', undefined, gone.cookie)).status).toBe(401);
  });

  it('lets a viewer read but not change anything', async () => {
    expect((await call('GET', 'board', undefined, viewer.cookie)).status).toBe(200);
    expect((await call('GET', 'directory', undefined, viewer.cookie)).status).toBe(200);
    const refused = await call('POST', 'people', { name: 'Zed Zane' }, viewer.cookie);
    expect(refused.status).toBe(403);
    expect(refused.data.error).toEqual({ code: 'ROLE', message: 'Your account can view but not change things.' });
    for (const r of allRoutes().filter((x) => x.role === 'editor' || x.role === 'admin')) {
      expect((await call(r.method, pathOf(r.pattern), r.method === 'GET' ? undefined : {}, viewer.cookie)).status, `${r.method} ${r.pattern}`).toBe(403);
    }
    expect((await call('GET', 'directory', undefined, viewer.cookie)).data.people.some((p: any) => p.name === 'Zed Zane')).toBe(false);
  });

  it('lets an editor change things but keeps admin routes closed', async () => {
    expect((await call('POST', 'people', { name: 'Fay Fenn' }, editor.cookie)).status).toBe(200);
    const admins = allRoutes().filter((x) => x.role === 'admin');
    expect(admins.map((r) => `${r.method} ${r.pattern}`)).toEqual(expect.arrayContaining(['GET export', 'POST import', 'GET auth/users', 'PATCH auth/users/:id', 'DELETE auth/users/:id', 'GET auth/invites', 'POST auth/invites', 'DELETE auth/invites/:code']));
    for (const r of admins) {
      const res = await call(r.method, pathOf(r.pattern), r.method === 'GET' ? undefined : {}, editor.cookie);
      expect(res.status, `${r.method} ${r.pattern}`).toBe(403);
      expect(res.data.error.message).toBe('Only an admin can do that.');
    }
  });

  it('lets an admin reach admin routes', async () => {
    expect((await call('GET', 'export', undefined, admin.cookie)).status).toBe(200);
    const users = await call('GET', 'auth/users', undefined, admin.cookie);
    expect(users.status).toBe(200);
    expect(users.data.find((u: any) => u.id === admin.id)).toMatchObject({ name: 'Ada Admin', role: 'admin', you: true, passkeys: 0 });
  });

  it('applies a change of role to sessions that already exist', async () => {
    const moving = await seedUser('Mo Moving', 'editor');
    expect((await call('PATCH', `auth/users/${moving.id}`, { role: 'viewer' }, admin.cookie)).status).toBe(200);
    expect((await call('POST', 'people', { name: 'Ned Nash' }, moving.cookie)).status).toBe(403);
    expect((await call('PATCH', `auth/users/${moving.id}`, { role: 'owner' }, admin.cookie)).status).toBe(400);
  });

  it('signs a removed person out everywhere', async () => {
    const leaving = await seedUser('Lou Leaving', 'editor');
    expect((await call('DELETE', `auth/users/${leaving.id}`, undefined, admin.cookie)).status).toBe(200);
    expect((await call('GET', 'board', undefined, leaving.cookie)).status).toBe(401);
    expect((await db.query('select 1 from sessions where user_id = $1', [leaving.id])).length).toBe(0);
    expect((await call('DELETE', `auth/users/${leaving.id}`, undefined, admin.cookie)).status).toBe(404);
  });

  it('signs out by deleting the session and clearing the cookie', async () => {
    const leaving = await seedUser('Sal Signout', 'viewer');
    const out = await call('POST', 'auth/logout', undefined, leaving.cookie);
    expect(out.status).toBe(200);
    expect(out.setCookie).toBe(`${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    expect((await db.query('select 1 from sessions where id = $1', [leaving.session])).length).toBe(0);
    expect((await call('GET', 'board', undefined, leaving.cookie)).status).toBe(401);
  });

  it('refuses state-changing sign-in requests sent from another site', async () => {
    expect((await call('POST', 'auth/logout', undefined, { ...viewer.cookie, origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call('POST', 'auth/login/options', undefined, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call('GET', 'board', undefined, viewer.cookie)).status).toBe(200);
  });
});

describe('the last admin', () => {
  let ada: Awaited<ReturnType<typeof seedUser>>;

  beforeAll(async () => {
    db = await freshDb();
    ada = await seedUser('Ada Admin', 'admin');
    await seedUser('Eddie Editor', 'editor');
  });

  it('cannot be demoted or removed', async () => {
    for (const res of [await call('PATCH', `auth/users/${ada.id}`, { role: 'editor' }, ada.cookie), await call('PATCH', `auth/users/${ada.id}`, { role: 'viewer' }, ada.cookie), await call('DELETE', `auth/users/${ada.id}`, undefined, ada.cookie)]) {
      expect(res.status).toBe(422);
      expect(res.data.error).toEqual({ code: 'LAST_ADMIN', message: 'There has to be at least one admin. Make someone else an admin first.' });
    }
    expect((await call('GET', 'session', undefined, ada.cookie)).data.user.role).toBe('admin');
    // Setting the role it already has is not a demotion.
    expect((await call('PATCH', `auth/users/${ada.id}`, { role: 'admin' }, ada.cookie)).status).toBe(200);
  });

  it('can step down once someone else is an admin, and then that person is the last', async () => {
    const bea = await seedUser('Bea Birch', 'viewer');
    expect((await call('PATCH', `auth/users/${bea.id}`, { role: 'admin' }, ada.cookie)).status).toBe(200);
    expect((await call('PATCH', `auth/users/${ada.id}`, { role: 'editor' }, ada.cookie)).status).toBe(200);
    expect((await call('GET', 'auth/users', undefined, ada.cookie)).status).toBe(403);
    expect((await call('DELETE', `auth/users/${bea.id}`, undefined, bea.cookie)).status).toBe(422);
    expect((await call('PATCH', `auth/users/${bea.id}`, { role: 'viewer' }, bea.cookie)).status).toBe(422);
    // With two admins either may remove themselves.
    expect((await call('PATCH', `auth/users/${ada.id}`, { role: 'admin' }, bea.cookie)).status).toBe(200);
    expect((await call('DELETE', `auth/users/${bea.id}`, undefined, bea.cookie)).status).toBe(200);
    expect((await call('DELETE', `auth/users/${ada.id}`, undefined, ada.cookie)).status).toBe(422);
  });
});

describe('first-run setup', () => {
  const adaKey = new Passkey();
  let adaCookie = '';

  beforeAll(async () => {
    db = await freshDb();
  });

  it('is offered only while nobody exists and a setup code is configured', async () => {
    expect((await call('GET', 'auth/state')).data).toEqual({ authMode: 'passkey', hasUsers: false, canSetup: true });
    vi.stubEnv('SETUP_CODE', '');
    expect((await call('GET', 'auth/state')).data).toEqual({ authMode: 'passkey', hasUsers: false, canSetup: false });
    // With no code configured, an empty or blank code must not count as a match.
    for (const code of ['', ' ', 'undefined']) expect((await call('POST', 'auth/register/options', { name: 'Ada Admin', code })).status).not.toBe(200);
    // Nothing slows guessing down, so a code short enough to guess is treated as no code at all.
    vi.stubEnv('SETUP_CODE', 'short-code');
    expect((await call('GET', 'auth/state')).data).toEqual({ authMode: 'passkey', hasUsers: false, canSetup: false });
    expect((await call('POST', 'auth/register/options', { name: 'Ada Admin', code: 'short-code' })).status).toBe(403);
  });

  it('refuses a wrong code without saying what was wrong with it', async () => {
    for (const code of ['wrong', `${SETUP}x`, SETUP.slice(0, -1), SETUP.toUpperCase()]) {
      const res = await call('POST', 'auth/register/options', { name: 'Ada Admin', code });
      expect(res.status).toBe(403);
      expect(res.data.error).toEqual({ code: 'CODE', message: 'That code is not valid or has been used.' });
    }
    expect(await count('auth_challenges')).toBe(0);
  });

  it('needs a name', async () => {
    const res = await call('POST', 'auth/register/options', { name: '   ', code: SETUP });
    expect(res.status).toBe(400);
    expect(res.data.error.message).toBe('Enter your name.');
  });

  it('asks for a passkey the person must unlock, bound to this site', async () => {
    const res = await call('POST', 'auth/register/options', { name: 'Ada Admin', code: SETUP });
    expect(res.status).toBe(200);
    expect(res.data.options.rp).toEqual({ name: 'Calling Tracker', id: 'localhost' });
    expect(res.data.options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    expect(res.data.options.user).toMatchObject({ name: 'Ada Admin', displayName: 'Ada Admin' });
    expect(res.data.options.attestation).toBe('none');
    const stored = await db.query<{ challenge: string; kind: string; expires_at: Date }>('select challenge, kind, expires_at from auth_challenges where id = $1', [res.data.challengeId]);
    expect(stored[0].challenge).toBe(res.data.options.challenge);
    expect(stored[0].kind).toBe('register');
    const life = new Date(stored[0].expires_at).getTime() - Date.now();
    expect(life).toBeGreaterThan(4 * 60 * 1000);
    expect(life).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it('does not create anyone when the answer fails its checks, and the challenge cannot be tried again', async () => {
    const wrong: Twist[] = [{ noUserVerification: true }, { origin: 'http://localhost.evil.example' }, { origin: 'https://localhost' }, { challenge: b64(randomBytes(32)) }];
    for (const twist of wrong) {
      const start = await call('POST', 'auth/register/options', { name: 'Ada Admin', code: SETUP });
      const bad = await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: new Passkey().create(start.data.options, twist) });
      expect(bad.status, JSON.stringify(twist)).toBe(400);
      expect(bad.data.error).toEqual({ code: 'PASSKEY', message: 'That passkey could not be checked. Try again.' });
      expect(bad.setCookie).toBeNull();
      // A correct answer to the same challenge is now too late.
      const retry = await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: new Passkey().create(start.data.options) });
      expect(retry.status).toBe(400);
      expect(retry.data.error.code).toBe('EXPIRED');
    }
    const otherSite = await register(new Passkey('example.org'), 'Ada Admin', SETUP);
    expect(otherSite.status).toBe(400);
    expect(await count('users')).toBe(0);
    expect(await count('credentials')).toBe(0);
    expect(await count('sessions')).toBe(0);
  });

  it('refuses a challenge that has run out, an unknown one and a malformed answer', async () => {
    const start = await call('POST', 'auth/register/options', { name: 'Ada Admin', code: SETUP });
    await db.query('update auth_challenges set expires_at = $1 where id = $2', [new Date(Date.now() - 1000), start.data.challengeId]);
    const late = await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: new Passkey().create(start.data.options) });
    expect(late.status).toBe(400);
    expect(late.data.error).toEqual({ code: 'EXPIRED', message: 'That took too long, or was already used. Start again.' });
    expect((await call('POST', 'auth/register/verify', { challengeId: 'nothing', response: new Passkey().create(start.data.options) })).data.error.code).toBe('EXPIRED');
    expect((await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: { id: 'x' } })).status).toBe(400);
    expect((await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId })).status).toBe(400);
    expect(await count('users')).toBe(0);
  });

  it('makes the first person the admin, signs them in, and then closes for good', async () => {
    await db.query('delete from auth_challenges');
    // Two people start with the code before either has finished.
    const first = await call('POST', 'auth/register/options', { name: '  Ada   Admin ', code: `  ${SETUP} ` });
    const second = await call('POST', 'auth/register/options', { name: 'Sly Second', code: SETUP });
    expect(second.status).toBe(200);

    const done = await call('POST', 'auth/register/verify', { challengeId: first.data.challengeId, response: adaKey.create(first.data.options) });
    expect(done.status).toBe(200);
    expect(done.data.user).toMatchObject({ name: 'Ada Admin', role: 'admin' });
    expect(done.setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000$`));
    adaCookie = done.cookie;

    const session = await db.query<{ id: string; expires_at: Date }>('select id, expires_at from sessions');
    expect(session).toHaveLength(1);
    // The cookie carries 32 random bytes; the table holds only their hash, which is no use as a cookie.
    const value = adaCookie.split('=')[1];
    expect(Buffer.from(value, 'base64url')).toHaveLength(32);
    expect(session[0].id).toBe(sessionKey(value));
    expect(session[0].id).not.toBe(value);
    expect((await call('GET', 'session', undefined, { cookie: `${SESSION_COOKIE}=${session[0].id}` })).status).toBe(401);
    expect(Math.round((new Date(session[0].expires_at).getTime() - Date.now()) / DAY)).toBe(30);

    expect((await call('GET', 'session', undefined, { cookie: adaCookie })).data.user).toMatchObject({ name: 'Ada Admin', role: 'admin' });
    expect((await call('GET', 'auth/users', undefined, { cookie: adaCookie })).data).toMatchObject([{ name: 'Ada Admin', role: 'admin', passkeys: 1, you: true }]);
    expect((await call('GET', 'auth/state')).data).toEqual({ authMode: 'passkey', hasUsers: true, canSetup: false });

    // The second person's challenge was made while the code was good. It is not good any more.
    const tooLate = await call('POST', 'auth/register/verify', { challengeId: second.data.challengeId, response: new Passkey().create(second.data.options) });
    expect(tooLate.status).toBe(403);
    expect(tooLate.data.error.code).toBe('CODE');
    const again = await call('POST', 'auth/register/options', { name: 'Sly Second', code: SETUP });
    expect(again.status).toBe(403);
    expect(again.data.error).toEqual({ code: 'CODE', message: 'That code is not valid or has been used.' });
    expect(await count('users')).toBe(1);
    expect(await count('auth_challenges')).toBe(0);
  });

  describe('signing in afterwards', () => {
    it('needs no name and starts a fresh session each time', async () => {
      const start = await call('POST', 'auth/login/options');
      expect(start.data.options).toMatchObject({ rpId: 'localhost', userVerification: 'required' });
      expect(start.data.options.allowCredentials ?? []).toEqual([]);

      adaKey.counter = 1;
      const res = await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: adaKey.get(start.data.options) }, { cookie: adaCookie });
      expect(res.status).toBe(200);
      expect(res.data.user).toMatchObject({ name: 'Ada Admin', role: 'admin' });
      expect(res.cookie).not.toBe(adaCookie);
      expect(res.setCookie).toContain('HttpOnly; SameSite=Lax');
      // The session this browser came with is replaced, not left behind.
      expect((await call('GET', 'session', undefined, { cookie: adaCookie })).status).toBe(401);
      expect((await call('GET', 'session', undefined, { cookie: res.cookie })).status).toBe(200);
      expect(await count('sessions')).toBe(1);
      expect((await db.query<{ counter: number }>('select counter from credentials'))[0].counter).toBe(1);
      adaCookie = res.cookie;

      // The same answer sent again finds its challenge gone.
      const replay = await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: adaKey.get(start.data.options) });
      expect(replay.status).toBe(400);
      expect(replay.data.error.code).toBe('EXPIRED');
      expect(replay.setCookie).toBeNull();
    });

    it('refuses an answer that fails any check, each time using up the challenge', async () => {
      adaKey.counter = 2;
      const wrong: Twist[] = [{ noUserVerification: true }, { origin: 'https://elsewhere.example' }, { challenge: b64(randomBytes(32)) }, { badSignature: true }];
      for (const twist of wrong) {
        const start = await call('POST', 'auth/login/options');
        const bad = await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: adaKey.get(start.data.options, twist) });
        expect(bad.status, JSON.stringify(twist)).toBe(400);
        expect(bad.data.error).toEqual({ code: 'PASSKEY', message: 'That passkey could not be checked. Try again.' });
        expect(bad.setCookie).toBeNull();
        expect((await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: adaKey.get(start.data.options) })).data.error.code).toBe('EXPIRED');
      }
      expect(await count('sessions')).toBe(1);
      expect(await count('auth_challenges')).toBe(0);
    });

    it('refuses a challenge that has run out, or one made for registering', async () => {
      const start = await call('POST', 'auth/login/options');
      await db.query('update auth_challenges set expires_at = $1 where id = $2', [new Date(Date.now() - 1000), start.data.challengeId]);
      expect((await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: adaKey.get(start.data.options) })).data.error.code).toBe('EXPIRED');

      const invite = await call('POST', 'auth/invites', { name: 'Kit Kind', role: 'viewer' }, { cookie: adaCookie });
      const reg = await call('POST', 'auth/register/options', { code: invite.data.code });
      expect(reg.status).toBe(200);
      expect((await call('POST', 'auth/login/verify', { challengeId: reg.data.challengeId, response: adaKey.get(reg.data.options) })).data.error.code).toBe('EXPIRED');
      // Being refused as the wrong kind must not use the challenge up for its real purpose.
      expect(await count('auth_challenges')).toBe(1);
      await call('DELETE', `auth/invites/${invite.data.code}`, undefined, { cookie: adaCookie });
      await db.query('delete from auth_challenges');
    });

    it('refuses a passkey it has never seen, and one presented under another account', async () => {
      const stranger = new Passkey();
      const res = await signIn(stranger);
      expect(res.status).toBe(400);
      expect(res.data.error.code).toBe('PASSKEY');
      expect(res.setCookie).toBeNull();

      const start = await call('POST', 'auth/login/options');
      const answer = adaKey.get(start.data.options);
      answer.response.userHandle = b64(Buffer.from('someone-else'));
      expect((await call('POST', 'auth/login/verify', { challengeId: start.data.challengeId, response: answer })).status).toBe(400);
    });

    it('refuses a use counter that goes backwards, which is what a copied passkey looks like', async () => {
      adaKey.counter = 7;
      expect((await signIn(adaKey)).status).toBe(200);
      expect((await db.query<{ counter: number }>('select counter from credentials'))[0].counter).toBe(7);
      adaKey.counter = 5;
      expect((await signIn(adaKey)).status).toBe(400);
      adaKey.counter = 7;
      expect((await signIn(adaKey)).status).toBe(400);
      adaKey.counter = 8;
      const ok = await signIn(adaKey);
      expect(ok.status).toBe(200);
      adaCookie = ok.cookie;
    });

    it('clears out expired sessions and challenges as it goes', async () => {
      const stale = await seedUser('Olive Old', 'viewer', -1000);
      await db.query("insert into auth_challenges (id, challenge, kind, expires_at) values ('old', 'x', 'login', $1)", [new Date(Date.now() - 1000)]);
      await call('POST', 'auth/login/options');
      expect((await db.query('select 1 from sessions where id = $1', [stale.session])).length).toBe(0);
      expect((await db.query("select 1 from auth_challenges where id = 'old'")).length).toBe(0);
      expect(await count('auth_challenges')).toBe(1);
      expect((await call('GET', 'session', undefined, { cookie: adaCookie })).status).toBe(200);
    });
  });
});

describe('invites', () => {
  let ada: Awaited<ReturnType<typeof seedUser>>;
  const invite = async (name: string, role: string) => call('POST', 'auth/invites', { name, role }, ada.cookie);

  beforeAll(async () => {
    db = await freshDb();
    ada = await seedUser('Ada Admin', 'admin');
  });

  it('are made by an admin with a random code and seven days to use it', async () => {
    const made = await invite('  Eddie   Editor ', 'editor');
    expect(made.status).toBe(200);
    expect(made.data).toMatchObject({ name: 'Eddie Editor', role: 'editor', createdBy: 'Ada Admin', expired: false });
    expect(Buffer.from(made.data.code, 'base64url')).toHaveLength(24);
    expect(Math.round((new Date(made.data.expiresAt).getTime() - Date.now()) / DAY)).toBe(7);
    const another = await invite('Vera Viewer', 'viewer');
    expect(another.data.code).not.toBe(made.data.code);
    const listed = await call('GET', 'auth/invites', undefined, ada.cookie);
    expect(listed.data.map((i: any) => i.name).sort()).toEqual(['Eddie Editor', 'Vera Viewer']);

    expect((await invite('', 'editor')).status).toBe(400);
    expect((await invite('Nat Nobody', 'owner')).status).toBe(400);
    expect((await call('DELETE', `auth/invites/${another.data.code}`, undefined, ada.cookie)).status).toBe(200);
    expect((await call('DELETE', `auth/invites/${another.data.code}`, undefined, ada.cookie)).status).toBe(404);
    // A revoked invite is as good as a wrong code.
    const revoked = await call('POST', 'auth/register/options', { name: 'Vera Viewer', code: another.data.code });
    expect(revoked.status).toBe(403);
    expect(revoked.data.error.message).toBe('That code is not valid or has been used.');
    await call('DELETE', `auth/invites/${made.data.code}`, undefined, ada.cookie);
  });

  it('give the invited person the name and role the admin chose', async () => {
    const made = await invite('Eddie Editor', 'editor');
    const key = new Passkey();
    const done = await register(key, '', made.data.code);
    expect(done.status).toBe(200);
    expect(done.data.user).toMatchObject({ name: 'Eddie Editor', role: 'editor' });
    expect((await call('GET', 'session', undefined, { cookie: done.cookie })).data.user).toMatchObject({ name: 'Eddie Editor', role: 'editor' });
    expect((await call('GET', 'auth/users', undefined, { cookie: done.cookie })).status).toBe(403);
    // They can sign in again with the same passkey.
    key.counter = 1;
    expect((await signIn(key)).data.user).toMatchObject({ name: 'Eddie Editor', role: 'editor' });
    // And the invite no longer shows as waiting.
    expect((await call('GET', 'auth/invites', undefined, ada.cookie)).data).toEqual([]);
    expect((await db.query<{ used_at: Date | null }>('select used_at from invites where code = $1', [made.data.code]))[0].used_at).not.toBeNull();
  });

  it('never let the person choose their own name or role', async () => {
    // Changes are recorded under the name, so an invited person must not be able to take an admin's.
    const made = await invite('Vera Viewer', 'viewer');
    const start = await call('POST', 'auth/register/options', { name: 'Ada Admin', code: made.data.code, role: 'admin' });
    expect(start.data.options.user).toMatchObject({ name: 'Vera Viewer', displayName: 'Vera Viewer' });
    const done = await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: new Passkey().create(start.data.options), role: 'admin', name: 'Ada Admin' });
    expect(done.data.user).toMatchObject({ name: 'Vera Viewer', role: 'viewer' });
  });

  it('work once', async () => {
    const made = await invite('Cal Cross', 'editor');
    // Two browsers open the same link before either finishes.
    const a = await call('POST', 'auth/register/options', { code: made.data.code });
    const b = await call('POST', 'auth/register/options', { code: made.data.code });
    expect([a.status, b.status]).toEqual([200, 200]);
    const before = await count('users');
    expect((await call('POST', 'auth/register/verify', { challengeId: a.data.challengeId, response: new Passkey().create(a.data.options) })).status).toBe(200);
    const second = await call('POST', 'auth/register/verify', { challengeId: b.data.challengeId, response: new Passkey().create(b.data.options) });
    expect(second.status).toBe(403);
    expect(second.data.error).toEqual({ code: 'CODE', message: 'That code is not valid or has been used.' });
    expect(second.setCookie).toBeNull();
    const third = await call('POST', 'auth/register/options', { name: 'Cal Cross', code: made.data.code });
    expect(third.status).toBe(403);
    expect(await count('users')).toBe(before + 1);
    expect((await call('DELETE', `auth/invites/${made.data.code}`, undefined, ada.cookie)).status).toBe(404);
  });

  it('stay usable when a first attempt fails', async () => {
    const made = await invite('Dot Dunn', 'viewer');
    expect((await register(new Passkey(), '', made.data.code, { noUserVerification: true })).status).toBe(400);
    expect((await register(new Passkey(), '', made.data.code)).status).toBe(200);
  });

  it('stop working after they expire, even part-way through', async () => {
    const made = await invite('Eve Elm', 'editor');
    const start = await call('POST', 'auth/register/options', { code: made.data.code });
    expect(start.status).toBe(200);
    await db.query('update invites set expires_at = $1 where code = $2', [new Date(Date.now() - 1000), made.data.code]);
    const before = await count('users');
    const late = await call('POST', 'auth/register/verify', { challengeId: start.data.challengeId, response: new Passkey().create(start.data.options) });
    expect(late.status).toBe(403);
    const fresh = await call('POST', 'auth/register/options', { name: 'Eve Elm', code: made.data.code });
    expect(fresh.status).toBe(403);
    expect(fresh.data.error.message).toBe('That code is not valid or has been used.');
    expect(await count('users')).toBe(before);
    expect((await call('GET', 'auth/invites', undefined, ada.cookie)).data).toMatchObject([{ name: 'Eve Elm', expired: true }]);
  });

  it('cannot be used with the setup code once anyone exists, and the same passkey cannot be registered twice', async () => {
    expect((await register(new Passkey(), 'Sly Second', SETUP)).status).toBe(403);
    const key = new Passkey();
    expect((await register(key, '', (await invite('Gus Green', 'viewer')).data.code)).status).toBe(200);
    const before = await count('users');
    expect((await register(key, '', (await invite('Gus Again', 'admin')).data.code)).status).toBe(400);
    expect(await count('users')).toBe(before);
  });
});

describe('configuration', () => {
  beforeAll(async () => {
    db = await freshDb();
  });

  it('refuses dev mode in production', () => {
    vi.stubEnv('AUTH_MODE', 'dev');
    expect(authMode()).toBe('dev');
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => authMode()).toThrow('AUTH_MODE=dev is not allowed when NODE_ENV=production.');
    vi.stubEnv('AUTH_MODE', 'passkey');
    expect(authMode()).toBe('passkey');
    vi.stubEnv('AUTH_MODE', '');
    expect(authMode()).toBe('passkey');
  });

  it('lets the local-demo override count only on this machine, never on a hosted deployment', () => {
    vi.stubEnv('AUTH_MODE', 'dev');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('HOSTNAME', '');
    vi.stubEnv('ALLOW_DEV_AUTH_FOR_LOCAL_DEMO', '');
    expect(() => authMode()).toThrow('AUTH_MODE=dev is not allowed when NODE_ENV=production.');
    // Only the exact value 1 is an override at all.
    vi.stubEnv('HOSTNAME', '127.0.0.1');
    vi.stubEnv('ALLOW_DEV_AUTH_FOR_LOCAL_DEMO', 'true');
    expect(() => authMode()).toThrow('AUTH_MODE=dev is not allowed when NODE_ENV=production.');

    vi.stubEnv('ALLOW_DEV_AUTH_FOR_LOCAL_DEMO', '1');
    // No HOSTNAME means the standalone server listens on every address.
    for (const host of ['', '0.0.0.0', 'callings.example.org', '192.168.1.20', '127.0.0.1.example.org']) {
      vi.stubEnv('HOSTNAME', host);
      expect(() => authMode(), host).toThrow('only counts when the server listens on this machine alone');
    }
    vi.stubEnv('HOSTNAME', '127.0.0.1');
    vi.stubEnv('VERCEL', '1');
    expect(() => authMode()).toThrow('ignored on a hosted deployment');

    vi.stubEnv('VERCEL', '');
    for (const host of ['127.0.0.1', 'localhost', '::1']) {
      vi.stubEnv('HOSTNAME', host);
      expect(authMode(), host).toBe('dev');
    }
  });

  it('refuses at start-up as well as on each request, by stopping the process', async () => {
    const { register } = await import('@/instrumentation');
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.stubEnv('NEXT_RUNTIME', 'nodejs');
      vi.stubEnv('AUTH_MODE', 'dev');
      vi.stubEnv('NODE_ENV', 'production');
      await register();
      expect(exit).toHaveBeenCalledWith(1);
      expect(said).toHaveBeenCalledWith('Refusing to start: AUTH_MODE=dev is not allowed when NODE_ENV=production.');
      exit.mockClear();
      vi.stubEnv('AUTH_MODE', 'passkey');
      await register();
      vi.stubEnv('AUTH_MODE', 'dev');
      vi.stubEnv('NODE_ENV', 'development');
      await register();
      expect(exit).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
      said.mockRestore();
    }
  });

  it('serves nothing at all when a production build is set to dev mode', async () => {
    vi.stubEnv('AUTH_MODE', 'dev');
    vi.stubEnv('NODE_ENV', 'production');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await call('GET', 'board')).status).toBe(500);
      expect((await call('GET', 'auth/state')).status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
  });

  it('will not guess the site in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    for (const env of [{}, { RP_ID: 'callings.example.org' }, { ORIGIN: 'https://callings.example.org' }] as Record<string, string>[]) {
      vi.stubEnv('RP_ID', env.RP_ID ?? '');
      vi.stubEnv('ORIGIN', env.ORIGIN ?? '');
      for (const path of ['auth/register/options', 'auth/register/verify', 'auth/login/options', 'auth/login/verify']) {
        const res = await call('POST', path, { name: 'Ada Admin', code: SETUP });
        expect(res.status, path).toBe(503);
        expect(res.data.error).toEqual({ code: 'NOT_CONFIGURED', message: 'Sign-in is not set up on this server yet. Whoever runs it needs to set RP_ID and ORIGIN.' });
      }
    }
    expect(await count('auth_challenges')).toBe(0);
  });

  it('refuses a site configuration no passkey could work on', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const wrong = [
      { RP_ID: 'callings.example.org', ORIGIN: 'http://callings.example.org' }, // not https
      { RP_ID: 'example.com', ORIGIN: 'https://callings.example.org' }, // another site
      { RP_ID: 'ngs.example.org', ORIGIN: 'https://callings.example.org' }, // only looks like a parent
      { RP_ID: 'callings.example.org', ORIGIN: 'https://callings.example.org/app' }, // not an origin
      { RP_ID: 'callings.example.org', ORIGIN: 'callings.example.org' },
    ];
    for (const env of wrong) {
      vi.stubEnv('RP_ID', env.RP_ID);
      vi.stubEnv('ORIGIN', env.ORIGIN);
      const res = await call('POST', 'auth/login/options');
      expect(res.status, JSON.stringify(env)).toBe(503);
      expect(res.data.error.code).toBe('NOT_CONFIGURED');
    }
    // A parent domain as the RP ID is allowed.
    vi.stubEnv('RP_ID', 'example.org');
    vi.stubEnv('ORIGIN', 'https://callings.example.org');
    expect((await call('POST', 'auth/login/options')).status).toBe(200);
    await db.query('delete from auth_challenges');
  });

  it('binds passkeys to the configured site and marks the cookie Secure over https', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RP_ID', 'callings.example.org');
    vi.stubEnv('ORIGIN', 'https://callings.example.org/');
    const start = await call('POST', 'auth/register/options', { name: 'Ada Admin', code: SETUP });
    expect(start.data.options.rp.id).toBe('callings.example.org');
    // A passkey made on the address the request happened to arrive at is not this site's.
    expect((await register(new Passkey('localhost', 'http://localhost'), 'Ada Admin', SETUP)).status).toBe(400);
    expect((await register(new Passkey('callings.example.org', 'http://callings.example.org'), 'Ada Admin', SETUP)).status).toBe(400);
    const key = new Passkey('callings.example.org', 'https://callings.example.org');
    const done = await register(key, 'Ada Admin', SETUP);
    expect(done.status).toBe(200);
    expect(done.setCookie).toMatch(/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
    key.counter = 1;
    expect((await signIn(key)).setCookie).toMatch(/; Secure$/);
    expect((await call('POST', 'auth/logout', undefined, { cookie: done.cookie })).setCookie).toMatch(/Max-Age=0; Secure$/);
  });

  it('has no passkey steps in dev mode', async () => {
    vi.stubEnv('AUTH_MODE', 'dev');
    expect((await call('GET', 'auth/state')).data).toMatchObject({ authMode: 'dev', canSetup: false });
    for (const path of ['auth/register/options', 'auth/register/verify', 'auth/login/options', 'auth/login/verify']) {
      const res = await call('POST', path, { name: 'Ada Admin', code: SETUP });
      expect(res.status, path).toBe(400);
      expect(res.data.error.code).toBe('DEV_MODE');
    }
    expect((await call('POST', 'auth/logout')).status).toBe(200);
  });
});

describe('small pieces', () => {
  it('compares secrets by value', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abd')).toBe(false);
    expect(sameSecret('abc', 'abcd')).toBe(false);
    expect(sameSecret('', 'abc')).toBe(false);
  });

  it('writes and reads the session cookie', () => {
    expect(sessionCookie('abc', false)).toBe('ct_session=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000');
    expect(sessionCookie('abc', true)).toBe('ct_session=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure');
    const req = (cookie: string) => new Request('http://localhost/', { headers: { cookie } });
    expect(readCookie(req('a=1; ct_session=abc; b=2'), SESSION_COOKIE)).toBe('abc');
    expect(readCookie(req('xct_session=abc'), SESSION_COOKIE)).toBeNull();
    expect(readCookie(req('ct_session=%'), SESSION_COOKIE)).toBeNull();
  });
});
