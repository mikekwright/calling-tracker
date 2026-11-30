// Applies pending migrations to the configured database and exits.
import { getDb } from '../src/db';

const db = await getDb();
console.log(`Database ready (${db.kind}).`);
await db.close();
