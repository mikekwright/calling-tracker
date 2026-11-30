// A person can be hidden from Members in need (the board's people without a calling) with a
// note saying why, and shown again with a note. The Directory lists who is hidden.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { MIGRATIONS, migrate, splitStatements } from '@/db/migrations';
import { getBoard, getDirectory, getPersonRecord } from '@/domain/board';
import { createCalling, hidePerson, unhidePerson } from '@/domain/directory';
import { leaveVacant, propose, selectProposal } from '@/domain/workflow';
import { handle } from '@/server/api';
import type { Ctx } from '@/domain/types';
import { ctxOf, emptyDb, expectRule, freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;

beforeEach(async () => {
  db = await freshDb();
  ({ ctx } = await tinyWard(db));
});

const needIds = async () => (await getBoard(ctx)).peopleWithoutCalling.map((p) => p.id);

describe('hiding a person from Members in need', () => {
  it('needs a note, leaves them out of the board, and keeps the note on the directory and record', async () => {
    // Without a calling in the tiny ward: Dot and Eve.
    expect(await needIds()).toEqual(['dot', 'eve']);
    const refused = await expectRule(hidePerson(ctx, 'dot', { note: '   ' }), 'REQUIRED');
    expect(refused.message).toContain('Dot Dunn');
    expect(await needIds()).toEqual(['dot', 'eve']);

    await hidePerson(ctx, 'dot', { note: 'Caring for a parent this winter' });
    expect(await needIds()).toEqual(['eve']);
    // Still everywhere else: proposing, the people list.
    expect((await getBoard(ctx)).people.map((p) => p.id)).toContain('dot');
    const dot = (await getDirectory(ctx)).people.find((p) => p.id === 'dot');
    expect(dot).toMatchObject({ hiddenFromNeed: true, hiddenNote: 'Caring for a parent this winter' });
    const record = await getPersonRecord(ctx, 'dot');
    expect(record).toMatchObject({ hiddenFromNeed: true, hiddenNote: 'Caring for a parent this winter' });
    expect(record.history[0]).toMatchObject({ actor: 'Tester', summary: 'Hid Dot Dunn from Members in need: Caring for a parent this winter' });

    await expectRule(hidePerson(ctx, 'dot', { note: 'Again' }), 'ALREADY_HIDDEN');
  });

  it('shows them again only with a note, and writes the event', async () => {
    await hidePerson(ctx, 'eve', { note: 'Away at school' });
    await expectRule(unhidePerson(ctx, 'eve', { note: '' }), 'REQUIRED');
    expect(await needIds()).toEqual(['dot']);
    await unhidePerson(ctx, 'eve', { note: 'Home for good' });
    expect(await needIds()).toEqual(['dot', 'eve']);
    expect((await getDirectory(ctx)).people.find((p) => p.id === 'eve')).toMatchObject({ hiddenFromNeed: false, hiddenNote: '' });
    const events = await db.query<{ action: string; actor: string; summary: string; person_id: string }>("select action, actor, summary, person_id from events where action like 'person.%hide' order by id");
    expect(events).toEqual([
      { action: 'person.hide', actor: 'Tester', summary: 'Hid Eve Elm from Members in need: Away at school', person_id: 'eve' },
      { action: 'person.unhide', actor: 'Tester', summary: 'Showed Eve Elm in Members in need again: Home for good', person_id: 'eve' },
    ]);
    await expectRule(unhidePerson(ctx, 'eve', { note: 'Again' }), 'NOT_HIDDEN');
  });

  it('keeps a person hidden after they are released, until they are shown again', async () => {
    await hidePerson(ctx, 'cal', { note: 'Asked for a rest after teaching' });
    // Cal serves as a teacher, so is not in need anyway; the flag stays for later.
    expect(await needIds()).not.toContain('cal');
    await db.query("update assignments set ended_on = '2026-12-01' where person_id = 'cal'");
    expect(await needIds()).not.toContain('cal');
  });

  it('refuses an unknown person', async () => {
    await expectRule(hidePerson(ctx, 'nobody', { note: 'x' }), 'NOT_FOUND');
  });
});

describe('the hide routes', () => {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handle(new Request(`http://localhost/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), path.split('/'), db);
    return { status: res.status, data: (await res.json()) as any };
  };

  it('POST people/:id/hide and people/:id/unhide take { note }', async () => {
    process.env.AUTH_MODE = 'dev';
    expect((await call('POST', 'people/dot/hide', { note: '' })).data.error.code).toBe('REQUIRED');
    expect((await call('POST', 'people/dot/hide', {})).status).toBe(400);
    expect((await call('POST', 'people/dot/hide', { note: 'Recovering from surgery' })).status).toBe(200);
    expect((await call('GET', 'board')).data.peopleWithoutCalling.map((p: any) => p.id)).toEqual(['eve']);
    expect((await call('POST', 'people/dot/unhide', { note: 'Ready to serve' })).status).toBe(200);
    expect((await call('GET', 'board')).data.peopleWithoutCalling.map((p: any) => p.id)).toEqual(['dot', 'eve']);
  });
});

describe('directory: the state of each calling', () => {
  it('says which callings are in Proposals, on the board, or dismissed', async () => {
    const made = await createCalling(ctx, { organizationId: 'music', title: 'Chorister' });
    const listOnly = await createCalling(ctx, { organizationId: 'music', title: 'Music Chair', open: false });
    expect(listOnly.openingId).toBeNull();
    const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
    await selectProposal(ctx, p.id);
    await leaveVacant(ctx, made.openingId!);

    const dir = await getDirectory(ctx);
    expect(dir.callings.find((c) => c.id === listOnly.id)).toMatchObject({ title: 'Music Chair', active: true });
    expect(dir.open.map((o) => o.callingId)).not.toContain(listOnly.id);
    expect(dir.vacant).toEqual([{ openingId: made.openingId, callingId: made.id, title: 'Chorister' }]);
    expect(dir.onBoard).toEqual([{ callingId: 'organist', kind: 'call', stage: 'pray', name: 'Dot Dunn' }]);
  });
});

describe('migration 004: hidden from Members in need', () => {
  it('adds the flag to an existing database, with everyone shown', async () => {
    const old = await emptyDb();
    await old.query('create table schema_migrations (id text primary key, applied_at timestamptz not null default now())');
    for (const m of MIGRATIONS.filter((m) => m.id < '004')) {
      for (const stmt of splitStatements(m.sql)) await old.query(stmt);
      await old.query('insert into schema_migrations (id) values ($1)', [m.id]);
    }
    await old.query("insert into people (id, name) values ('p1', 'Ida Ivey'), ('p2', 'Jon Jory')");
    expect(await migrate(old)).toEqual(['004_people_hidden_from_need']);
    expect(await old.query('select id, hidden_from_need, hidden_note from people order by id')).toEqual([
      { id: 'p1', hidden_from_need: false, hidden_note: '' },
      { id: 'p2', hidden_from_need: false, hidden_note: '' },
    ]);
    const c = ctxOf(old);
    await hidePerson(c, 'p2', { note: 'Moving soon' });
    expect((await getBoard(c)).peopleWithoutCalling.map((p) => p.id)).toEqual(['p1']);
  });
});
