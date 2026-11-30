import { openPg, openPglite, type Db } from './adapter';
import { migrate } from './migrations';

// One database handle per server process, created on first use. Stored on
// globalThis so development hot-reloads do not open a second one.
const holder = globalThis as unknown as { __callingTrackerDb?: Promise<Db> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  const db = url ? await openPg(url) : await openPglite(process.env.PGLITE_DIR ?? (process.env.NODE_ENV === 'test' ? undefined : '.data/pglite'));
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
