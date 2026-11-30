import { openPglite, type Db } from '@/db/adapter';
import { migrate } from '@/db/migrations';
import { addCalling, addLeader, addOrganization, addPerson, setAssignment } from '@/domain/directory';
import type { Ctx } from '@/domain/types';

export const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

export async function freshDb(): Promise<Db> {
  const db = await openPglite();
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
