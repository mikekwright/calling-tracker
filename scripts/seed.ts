// Loads the invented sample ward into an empty database and exits.
import { getDb } from '../src/db';
import { isEmpty, seed } from '../src/domain/seed';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load sample data when NODE_ENV=production.');
const db = await getDb();
if (await isEmpty(db)) {
  await seed(db);
  console.log('Sample ward loaded.');
} else {
  console.log('The database already has people in it. Nothing was loaded.');
}
await db.close();
