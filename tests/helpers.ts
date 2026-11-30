import { randomBytes } from 'node:crypto';
import { openPg, openPglite, type Db } from '@/db/adapter';
import { migrate } from '@/db/migrations';
import { addCalling, addLeader, addOrganization, addPerson, setAssignment } from '@/domain/directory';
import type { Ctx } from '@/domain/types';

export const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

/**
 * An empty database. In-process by default. With TEST_DATABASE_URL set, a new
 * schema in that real Postgres instead, so the same tests run on both backends:
 *   TEST_DATABASE_URL=postgres://user@localhost:5432/dbname npm test
 */
export async function emptyDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openPglite();
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const admin = await openPg(url);
  await admin.query(`create schema ${schema}`);
  await admin.close();
  const scoped = new URL(url);
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  return openPg(scoped.toString());
}

export async function freshDb(): Promise<Db> {
  const db = await emptyDb();
  await migrate(db);
  return db;
}

export const ctxOf = (db: Db, daysFromNow = 0): Ctx => ({ db, actor: 'Tester', now: new Date(NOW.getTime() + daysFromNow * DAY) });

/** A tiny ward: one-person and shared callings, a few people, both assignee groups. */
export async function tinyWard(db: Db) {
  const ctx = ctxOf(db);
  await addOrganization(ctx, { id: 'primary', name: 'Primary' });
  await addOrganization(ctx, { id: 'music', name: 'Music' });
  await addCalling(ctx, { id: 'president', organizationId: 'primary', title: 'Primary President' });
  await addCalling(ctx, { id: 'teacher', organizationId: 'primary', title: 'Primary Teacher', multiple: true });
  await addCalling(ctx, { id: 'organist', organizationId: 'music', title: 'Ward Organist' });
  await addCalling(ctx, { id: 'choir', organizationId: 'music', title: 'Choir Member', multiple: true });
  for (const [id, name] of [['ann', 'Ann Able'], ['bea', 'Bea Birch'], ['cal', 'Cal Cross'], ['dot', 'Dot Dunn'], ['eve', 'Eve Elm']]) await addPerson(ctx, { id, name });
  await addLeader(ctx, { id: 'bishop', name: 'Bishop Hall', group: 'calling' });
  await addLeader(ctx, { id: 'clerk', name: 'Clerk Lee', group: 'recording' });
  const a = {
    beaPresident: (await setAssignment(ctx, { personId: 'bea', callingId: 'president' })).id,
    annTeacher: (await setAssignment(ctx, { personId: 'ann', callingId: 'teacher' })).id,
    annChoir: (await setAssignment(ctx, { personId: 'ann', callingId: 'choir' })).id,
    calTeacher: (await setAssignment(ctx, { personId: 'cal', callingId: 'teacher' })).id,
  };
  return { ctx, a };
}

export async function expectRule(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (err: any) {
    if (err?.code === code) return err as { code: string; message: string };
    throw new Error(`expected rule ${code}, got ${err?.code ?? err}`);
  }
  throw new Error(`expected rule ${code}, but the call succeeded`);
}
