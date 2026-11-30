import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openPg, openPglite, type Db } from './adapter';
import { migrate } from './migrations';

// One database handle per server process, created on first use. Stored on
// globalThis so development hot-reloads do not open a second one.
const holder = globalThis as unknown as { __callingTrackerDb?: Promise<Db> };

/**
 * Where the in-process database is kept when there is no DATABASE_URL: PGLITE_DIR if set,
 * otherwise a folder of this user's outside the project, so the development server never
 * sees database writes as source changes and a fresh checkout needs no folder made by hand.
 * The folder is named after the checkout (its name and a short hash of its full path), so
 * two checkouts never share one database. Tests keep theirs in memory.
 */
export function pgliteDir(env: NodeJS.ProcessEnv = process.env, projectDir = process.cwd()): string | undefined {
  if (env.PGLITE_DIR?.trim()) return env.PGLITE_DIR.trim();
  if (env.NODE_ENV === 'test') return undefined;
  const state = env.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state');
  // Only names the folder; nothing in the project is read through this path. Without the
  // comment Turbopack treats a path built from process.cwd() as reaching every file in the
  // project and copies the whole checkout into .next/standalone.
  const project = resolve(/*turbopackIgnore: true*/ projectDir);
  const name = basename(project).replace(/[^A-Za-z0-9._-]+/g, '-') || 'project';
  return join(state, 'calling-tracker', `${name}-${createHash('sha256').update(project).digest('hex').slice(0, 8)}`, 'pglite');
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  const dir = url ? undefined : pgliteDir();
  if (dir) console.log(`[db] in-process database at ${dir}`);
  const db = url ? await openPg(url) : await openPglite(dir);
  await migrate(db);
  if (process.env.SEED === '1') {
    const { isEmpty, seed } = await import('@/domain/seed');
    if (await isEmpty(db)) await seed(db);
  }
  return db;
}

export function getDb(): Promise<Db> {
  if (!holder.__callingTrackerDb) {
    holder.__callingTrackerDb = open().catch((err) => {
      holder.__callingTrackerDb = undefined;
      throw err;
    });
  }
  return holder.__callingTrackerDb;
}
