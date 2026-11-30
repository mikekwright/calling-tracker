import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { pgConnection, readCaCertificate } from '@/db/connection';
import { MIGRATIONS, migrate, splitStatements } from '@/db/migrations';
import { addPerson } from '@/domain/directory';
import { ctxOf, emptyDb, freshDb } from './helpers';

const DATA_API_ROLES = ['anon', 'authenticated'];

/** What a Supabase project looks like before the app's first start, as far as grants go. */
async function likeSupabase(db: Db) {
  for (const role of DATA_API_ROLES) {
    await db.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$`);
    // The app's role must be able to `set role` to them to try the tables as them.
    await db.query(`grant ${role} to current_user`).catch(() => {});
  }
  const [{ schema }] = await db.query<{ schema: string }>('select current_schema() as schema');
  const roles = DATA_API_ROLES.join(', ');
  await db.query(`grant usage on schema ${schema} to ${roles}`);
  await db.query(`alter default privileges in schema ${schema} grant all on tables to ${roles}`);
  await db.query(`alter default privileges in schema ${schema} grant all on sequences to ${roles}`);
}

async function tablesOf(db: Db): Promise<string[]> {
  return (await db.query<{ tablename: string }>('select tablename from pg_tables where schemaname = current_schema() order by 1')).map((r) => r.tablename);
}

/** Runs one statement as another role, in a transaction of its own. */
async function as(db: Db, role: string, sql: string) {
  return db.tx(async (t) => {
    await t.query(`set local role ${role}`);
    return t.query(sql);
  });
}

describe('tables are closed to a host\'s Data API roles', () => {
  let db: Db;
  afterEach(() => db?.close());

  it('without the lockdown migration the roles can read the tables (the problem)', async () => {
    db = await emptyDb();
    await likeSupabase(db);
    const all = MIGRATIONS.splice(1);
    try {
      await migrate(db);
    } finally {
      MIGRATIONS.push(...all);
    }
    for (const role of DATA_API_ROLES) await expect(as(db, role, 'select * from people')).resolves.toEqual([]);
  });

  it('after migrations anon and authenticated cannot select from any table; the app can', async () => {
    db = await emptyDb();
    await likeSupabase(db);
    await migrate(db);
    await addPerson(ctxOf(db), { id: 'ann', name: 'Ann Able' });

    const tables = await tablesOf(db);
    expect(tables).toHaveLength(16);
    for (const role of DATA_API_ROLES) {
      for (const table of tables) {
        await expect(as(db, role, `select * from ${table}`), `${role} on ${table}`).rejects.toThrow(/permission denied/);
      }
      await expect(as(db, role, "insert into people (id, name) values ('x', 'X')")).rejects.toThrow(/permission denied/);
      await expect(as(db, role, "select nextval('events_id_seq')")).rejects.toThrow(/permission denied/);
    }

    // The app's own role reads and writes every table as before.
    for (const table of tables) await db.query(`select * from ${table}`);
    expect(await db.query('select id, name from people')).toEqual([{ id: 'ann', name: 'Ann Able' }]);
    expect((await db.query('select action from events')).length).toBeGreaterThan(0);
  });

  it('row level security still hides the rows if a grant is put back by hand', async () => {
    db = await emptyDb();
    await likeSupabase(db);
    await migrate(db);
    await addPerson(ctxOf(db), { id: 'ann', name: 'Ann Able' });
    await db.query('grant select on people to anon');
    expect(await as(db, 'anon', 'select * from people')).toEqual([]);
    expect(await db.query('select id from people')).toEqual([{ id: 'ann' }]);
  });

  it('a table created later is not granted to the roles by default', async () => {
    db = await emptyDb();
    await likeSupabase(db);
    await migrate(db);
    await db.query('create table later_table (id text primary key)');
    for (const role of DATA_API_ROLES) await expect(as(db, role, 'select * from later_table')).rejects.toThrow(/permission denied/);
  });

  it('every table has row level security on (add new tables to a lockdown block in their migration)', async () => {
    db = await freshDb();
    const open = await db.query<{ relname: string }>(
      "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = current_schema() and c.relkind = 'r' and not c.relrowsecurity",
    );
    expect(open.map((r) => r.relname)).toEqual([]);
  });

  it('is harmless where the roles do not exist', async () => {
    // The in-process database and a plain Postgres have no anon/authenticated roles;
    // freshDb() above and every other test file run that way.
    db = await freshDb();
    expect((await db.query<{ id: string }>('select id from schema_migrations order by id')).map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
  });
});

describe('migration runner', () => {
  it('splits on a semicolon at the end of a line', () => {
    expect(splitStatements('create table a (id int);\ncreate table b (\n  id int\n);\n')).toEqual(['create table a (id int)', 'create table b (\n  id int\n)']);
  });

  it('keeps a dollar-quoted body whole', () => {
    const block = 'do $$\nbegin\n  perform 1;\n  perform 2;\nend\n$$';
    expect(splitStatements(`select 1;\n${block};\nselect 2;\n`)).toEqual(['select 1', block, 'select 2']);
    const tagged = "do $outer$\nbegin\n  execute $$select ';'$$;\n  perform 1;\nend\n$outer$";
    expect(splitStatements(`${tagged};\nselect 3`)).toEqual([tagged, 'select 3']);
  });

  it('does not mistake $1 parameters for a quote', () => {
    expect(splitStatements('select $1;\nselect $2;\n')).toEqual(['select $1', 'select $2']);
  });

  it('is safe to run twice, and concurrently, on one database', async () => {
    const db = await emptyDb();
    try {
      const runs = await Promise.all([migrate(db), migrate(db), migrate(db)]);
      expect(runs.flat().sort()).toEqual(MIGRATIONS.map((m) => m.id));
      expect(await migrate(db)).toEqual([]);
    } finally {
      await db.close();
    }
  });
});

describe('database connection settings', () => {
  const PEM = '-----BEGIN CERTIFICATE-----\nMIIBsample\n-----END CERTIFICATE-----';
  const remote = 'postgres://app:secret@db.example.org:6543/postgres';
  const prod = { NODE_ENV: 'production' };

  it('leaves local development alone: no TLS needed for sockets and loopback, even in production', () => {
    for (const url of [
      'postgres://app@localhost:5432/calling',
      'postgres://app@127.0.0.1/calling',
      'postgres://app@[::1]:5432/calling',
      'postgres:///calling?host=/run/postgresql',
      'postgres://app@%2Frun%2Fpostgresql/calling',
      '/run/postgresql calling',
      'socket:/run/postgresql?db=calling',
    ]) {
      expect(pgConnection(url, prod), url).toEqual({ connectionString: url });
    }
  });

  it('outside production an unencrypted remote connection is passed through unchanged', () => {
    expect(pgConnection(remote, {})).toEqual({ connectionString: remote });
    expect(pgConnection(remote, { NODE_ENV: 'development' })).toEqual({ connectionString: remote });
  });

  it('in production an unencrypted connection to another machine is refused', () => {
    expect(() => pgConnection(remote, prod)).toThrow(/without encryption in production/);
    expect(() => pgConnection(`${remote}?sslmode=disable`, prod)).toThrow(/without encryption/);
    expect(() => pgConnection('postgres://app:secret@10.0.0.5/postgres', prod)).toThrow(/without encryption/);
  });

  it('the refusal names the host but never the password', () => {
    try {
      pgConnection(remote, prod);
      throw new Error('expected a refusal');
    } catch (err: any) {
      expect(err.message).toContain('db.example.org');
      expect(err.message).not.toContain('secret');
    }
  });

  it('in production an encrypted string is accepted as written', () => {
    for (const tail of ['?uselibpqcompat=true&sslmode=require', '?sslmode=require', '?sslmode=verify-full', '?sslmode=no-verify', '?ssl=true']) {
      expect(pgConnection(remote + tail, prod)).toEqual({ connectionString: remote + tail });
    }
  });

  it('DATABASE_ALLOW_UNENCRYPTED=1 allows it explicitly', () => {
    expect(pgConnection(remote, { ...prod, DATABASE_ALLOW_UNENCRYPTED: '1' })).toEqual({ connectionString: remote });
    expect(() => pgConnection(remote, { ...prod, DATABASE_ALLOW_UNENCRYPTED: 'no' })).toThrow();
  });

  it('DATABASE_CA_CERT turns on full verification and replaces TLS settings in the string', () => {
    const out = pgConnection(`${remote}?uselibpqcompat=true&sslmode=require&application_name=ct`, { ...prod, DATABASE_CA_CERT: PEM });
    expect(out.connectionString).toBe(`${remote}?application_name=ct`);
    expect(out.ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
    expect(pgConnection(remote, { DATABASE_CA_CERT: PEM }).ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it('with a certificate, sslmode=verify-ca skips only the host name check', () => {
    const out = pgConnection(`${remote}?sslmode=verify-ca`, { DATABASE_CA_CERT: PEM });
    expect(out.ssl?.rejectUnauthorized).toBe(true);
    expect(out.ssl?.checkServerIdentity?.()).toBeUndefined();
    expect(out.ssl?.checkServerIdentity).toBeTypeOf('function');
  });

  it('a certificate together with sslmode=disable is a mistake, not a silent choice', () => {
    expect(() => pgConnection(`${remote}?sslmode=disable`, { DATABASE_CA_CERT: PEM })).toThrow(/turns encryption off/);
  });

  it('reads the certificate as PEM, as one line with \\n, or as base64', () => {
    expect(readCaCertificate(undefined)).toBeUndefined();
    expect(readCaCertificate('  ')).toBeUndefined();
    expect(readCaCertificate(PEM)).toBe(PEM);
    expect(readCaCertificate(PEM.replace(/\n/g, '\\n'))).toBe(PEM);
    expect(readCaCertificate(Buffer.from(PEM).toString('base64'))).toBe(PEM);
    expect(() => readCaCertificate('not a certificate')).toThrow(/not a certificate/);
  });
});
