// The same-origin check on state-changing requests, and where the local database is kept.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pgliteDir } from '@/db';
import type { Db } from '@/db/adapter';
import { handle } from '@/server/api';
import { freshDb } from './helpers';

let db: Db;
let n = 0;
/** A write as the server sees it: `url` is what the server believes its address is, `headers` what the browser sent. */
const write = async (headers: Record<string, string>, url = 'http://localhost:3000') => {
  const res = await handle(new Request(`${url}/api/people`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name: `Pat Pine ${++n}` }) }), ['people'], db);
  const data = (await res.json()) as any;
  return res.status === 403 ? `refused: ${data.error.code}` : res.status;
};
const REFUSED = 'refused: ORIGIN';

beforeAll(async () => {
  db = await freshDb();
});
beforeEach(() => {
  vi.stubEnv('AUTH_MODE', 'dev');
  vi.stubEnv('ORIGIN', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('same-origin check without ORIGIN (a local run)', () => {
  it('passes a page on the host the browser addressed', async () => {
    expect(await write({ host: 'localhost:3000', origin: 'http://localhost:3000' })).toBe(200);
    // The development server says "localhost" in the request URL even when the browser is on 127.0.0.1.
    expect(await write({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })).toBe(200);
    expect(await write({ host: '[::1]:3000', origin: 'http://[::1]:3000' })).toBe(200);
    // No Origin header: not a page in a browser (curl, a script).
    expect(await write({ host: 'localhost:3000' })).toBe(200);
  });

  it('refuses another site', async () => {
    for (const host of ['localhost:3000', '127.0.0.1:3000']) {
      expect(await write({ host, origin: 'https://elsewhere.example' })).toBe(REFUSED);
      expect(await write({ host, origin: 'http://localhost.elsewhere.example:3000' })).toBe(REFUSED);
      // Same machine, another port or scheme: a different program's pages.
      expect(await write({ host, origin: 'http://127.0.0.1:4000' })).toBe(REFUSED);
      expect(await write({ host, origin: `https://${host}` })).toBe(REFUSED);
      // What a sandboxed frame or a file sends.
      expect(await write({ host, origin: 'null' })).toBe(REFUSED);
    }
    // The other loopback name is still another origin to the browser.
    expect(await write({ host: '127.0.0.1:3000', origin: 'http://[::1]:3000' })).toBe(REFUSED);
  });

  it('does not take the site from forwarded headers', async () => {
    const forwarded = { 'x-forwarded-host': 'elsewhere.example', 'x-forwarded-proto': 'https', forwarded: 'host=elsewhere.example;proto=https' };
    expect(await write({ host: 'localhost:3000', origin: 'https://elsewhere.example', ...forwarded })).toBe(REFUSED);
  });

  it('refuses another site\'s name pointed at this machine', async () => {
    // The browser is on http://elsewhere.example:3000, which resolves to 127.0.0.1, so Host matches Origin.
    // The packaged build tried out on a laptop is a production run without ORIGIN.
    vi.stubEnv('ALLOW_DEV_AUTH_FOR_LOCAL_DEMO', '1');
    vi.stubEnv('HOSTNAME', '127.0.0.1');
    vi.stubEnv('VERCEL', '');
    for (const env of ['development', 'production']) {
      vi.stubEnv('NODE_ENV', env);
      expect(await write({ host: 'elsewhere.example:3000', origin: 'http://elsewhere.example:3000' })).toBe(REFUSED);
      expect(await write({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })).toBe(200);
    }
  });
});

describe('same-origin check with ORIGIN set', () => {
  const SITE = 'https://callings.example.org';
  beforeEach(() => {
    vi.stubEnv('ORIGIN', SITE);
  });

  it('passes that origin, whatever the server thinks its own address is', async () => {
    expect(await write({ host: 'callings.example.org', origin: SITE }, 'http://10.0.0.5:3000')).toBe(200);
    vi.stubEnv('ORIGIN', `${SITE}/`);
    expect(await write({ host: 'callings.example.org', origin: SITE }, SITE)).toBe(200);
  });

  it('passes only that origin, even if Host or a forwarded header says otherwise', async () => {
    for (const env of ['production', 'development']) {
      vi.stubEnv('NODE_ENV', env);
      // A made-up Host that matches the foreign origin.
      expect(await write({ host: 'elsewhere.example', origin: 'https://elsewhere.example' }, SITE)).toBe(REFUSED);
      expect(await write({ host: 'elsewhere.example', origin: 'https://elsewhere.example' }, 'https://elsewhere.example')).toBe(REFUSED);
      expect(await write({ host: 'callings.example.org', origin: 'https://elsewhere.example', 'x-forwarded-host': 'elsewhere.example', 'x-forwarded-proto': 'https' }, SITE)).toBe(REFUSED);
      // The address the server itself listens on is not the site either.
      expect(await write({ host: 'localhost:3000', origin: 'http://localhost:3000' })).toBe(REFUSED);
      expect(await write({ host: 'callings.example.org', origin: 'http://callings.example.org' }, SITE)).toBe(REFUSED);
    }
  });
});

describe('where the in-process database is kept', () => {
  it('uses PGLITE_DIR when set', () => {
    expect(pgliteDir({ PGLITE_DIR: '/somewhere/else' } as any, '/work/app')).toBe('/somewhere/else');
  });

  it('defaults to a per-user state folder outside the project, one per checkout', () => {
    const a = pgliteDir({ XDG_STATE_HOME: '/state' } as any, '/work/one/calling-tracker')!;
    const b = pgliteDir({ XDG_STATE_HOME: '/state' } as any, '/work/two/calling-tracker')!;
    expect(a).toMatch(/^\/state\/calling-tracker\/calling-tracker-[0-9a-f]{8}\/pglite$/);
    expect(b).not.toBe(a);
    expect(pgliteDir({ XDG_STATE_HOME: '/state' } as any, '/work/one/calling-tracker')).toBe(a);
    expect(pgliteDir({} as any, '/work/app')!.startsWith(join(homedir(), '.local', 'state', 'calling-tracker', 'app-'))).toBe(true);
  });

  it('stays in memory under test', () => {
    expect(pgliteDir({ NODE_ENV: 'test' } as any, '/work/app')).toBeUndefined();
  });
});
