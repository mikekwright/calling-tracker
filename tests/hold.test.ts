// On hold is a state of a change, not a stage: a change keeps its stage, carries
// a note, and cannot be changed in any way until it is taken off hold.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { MIGRATIONS, migrate, splitStatements } from '@/db/migrations';
import { getBoard, getHistory, getPersonRecord } from '@/domain/board';
import { advance, cancelChange, moveChanges, propose, putOnHold, recordResponse, releaseOnly, selectProposal, takeOffHold, updateChange } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { ctxOf, emptyDb, expectRule, freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;
let a: Awaited<ReturnType<typeof tinyWard>>['a'];

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
});

const row = async (id: string) =>
  (await db.query<{ stage: string; status: string; on_hold: boolean; hold_note: string; response: string | null }>('select stage, status, on_hold, hold_note, response from changes where id = $1', [id]))[0];

/** Dot is called as Ward Organist; returns the call's id. */
async function dotsCall() {
  const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
  return (await selectProposal(ctx, p.id)).changeIds[0];
}

describe('putting a change on hold', () => {
  it('needs a note, keeps the stage, and shows the note on the board', async () => {
    const id = await dotsCall();
    await expectRule(putOnHold(ctx, { changeIds: [id], note: '  ' }), 'REQUIRED');
    await putOnHold(ctx, { changeIds: [id], note: 'Waiting for the new year' });
    expect(await row(id)).toMatchObject({ stage: 'pray', on_hold: true, hold_note: 'Waiting for the new year' });
    const card = (await getBoard(ctx)).changes.find((c) => c.id === id)!;
    expect(card).toMatchObject({ onHold: true, holdNote: 'Waiting for the new year', nextStage: null });
    await expectRule(putOnHold(ctx, { changeIds: [id], note: 'Again' }), 'ON_HOLD');
  });

  it('refuses a complete change', async () => {
    const { changeIds } = await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds, outcome: 'accepted' });
    await moveChanges(ctx, { changeIds, stage: 'record', leaderId: 'clerk' });
    await moveChanges(ctx, { changeIds, stage: 'complete' });
    const err = await expectRule(putOnHold(ctx, { changeIds, note: 'Too late' }), 'COMPLETE');
    expect(err.message).toBe("Ann Able's release as Choir Member is complete, so it cannot be put on hold.");
  });

  it('refuses every kind of change while on hold, with a plain message', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'president' });
    const s = await selectProposal(ctx, p.id);
    const call = s.changeIds[0];
    const release = s.changeIds[1];
    await moveChanges(ctx, { changeIds: s.changeIds, stage: 'schedule', leaderId: 'bishop' });
    await putOnHold(ctx, { changeIds: [call, release], note: 'Bishop away' });

    const message = "Dot Dunn's call as Primary President is on hold. Take it off hold first.";
    expect((await expectRule(moveChanges(ctx, { changeIds: [call], stage: 'pray' }), 'ON_HOLD')).message).toBe(message);
    await expectRule(moveChanges(ctx, { changeIds: [call], stage: 'ready' }), 'ON_HOLD');
    await expectRule(advance(ctx, { changeIds: [call] }), 'ON_HOLD');
    await expectRule(updateChange(ctx, call, { scheduleLeaderId: null }), 'ON_HOLD');
    await expectRule(updateChange(ctx, call, { appointmentAt: 'Thu 7:00 pm' }), 'ON_HOLD');
    await expectRule(updateChange(ctx, call, { announceOn: '2026-12-06' }), 'ON_HOLD');
    await expectRule(updateChange(ctx, call, { note: 'A note' }), 'ON_HOLD');
    await expectRule(recordResponse(ctx, { changeIds: [call], outcome: 'accepted' }), 'ON_HOLD');
    await expectRule(recordResponse(ctx, { changeIds: [call], outcome: 'declined', reason: 'No' }), 'ON_HOLD');
    await expectRule(cancelChange(ctx, call), 'ON_HOLD');
    // Releases follow the same rules.
    const releaseMessage = "Bea Birch's release as Primary President is on hold. Take it off hold first.";
    expect((await expectRule(moveChanges(ctx, { changeIds: [release], stage: 'ready' }), 'ON_HOLD')).message).toBe(releaseMessage);
    await expectRule(cancelChange(ctx, release), 'ON_HOLD');
    await expectRule(updateChange(ctx, release, { note: 'A note' }), 'ON_HOLD');

    // Nothing changed.
    expect(await row(call)).toMatchObject({ stage: 'schedule', status: 'active', on_hold: true });
    expect(await row(release)).toMatchObject({ stage: 'schedule', status: 'active', on_hold: true });
  });

  it('is taken off hold with a note, and can then be changed again', async () => {
    const id = await dotsCall();
    await putOnHold(ctx, { changeIds: [id], note: 'Waiting for the new year' });
    await expectRule(takeOffHold(ctx, { changeIds: [id], note: '' }), 'REQUIRED');
    await takeOffHold(ctx, { changeIds: [id], note: 'The new year is here' });
    expect(await row(id)).toMatchObject({ stage: 'pray', on_hold: false, hold_note: '' });
    await expectRule(takeOffHold(ctx, { changeIds: [id], note: 'Again' }), 'NOT_ON_HOLD');
    await moveChanges(ctx, { changeIds: [id], stage: 'schedule', leaderId: 'bishop' });
    expect((await row(id)).stage).toBe('schedule');
  });

  it('writes both notes to the history and the person`s record, with the actor', async () => {
    const id = await dotsCall();
    await putOnHold(ctxOf(db), { changeIds: [id], note: 'Waiting for the new year' });
    await takeOffHold({ ...ctxOf(db), actor: 'Second Tester' }, { changeIds: [id], note: 'The new year is here' });
    const history = await getHistory(ctx, { changeIds: [id] });
    expect(history.slice(0, 2).map((h) => `${h.actor}: ${h.summary}`)).toEqual([
      "Second Tester: Took Dot Dunn's call as Ward Organist off hold: The new year is here",
      "Tester: Put Dot Dunn's call as Ward Organist on hold: Waiting for the new year",
    ]);
    const record = await getPersonRecord(ctx, 'dot');
    expect(record.history.map((h) => h.summary)).toContain("Put Dot Dunn's call as Ward Organist on hold: Waiting for the new year");
  });
});

describe('recording a response after the appointment', () => {
  async function scheduled(withRelease = false) {
    const p = await propose(ctx, { personId: 'ann', callingId: 'organist', releaseAssignmentIds: withRelease ? [a.annTeacher] : [] });
    const s = await selectProposal(ctx, p.id);
    await moveChanges(ctx, { changeIds: s.changeIds, stage: 'schedule', leaderId: 'bishop' });
    return s.changeIds;
  }

  it('accepted goes to Ready to announce, not on hold', async () => {
    const [call] = await scheduled();
    await recordResponse(ctx, { changeIds: [call], outcome: 'accepted' });
    expect(await row(call)).toMatchObject({ stage: 'ready', on_hold: false, response: 'accepted' });
  });

  it('accepted, but hold goes to Ready to announce, on hold, and needs a note', async () => {
    const ids = await scheduled(true);
    await expectRule(recordResponse(ctx, { changeIds: ids, outcome: 'hold' }), 'REQUIRED');
    await recordResponse(ctx, { changeIds: ids, outcome: 'hold', note: 'Announce after the new teacher starts' });
    for (const id of ids) expect(await row(id)).toMatchObject({ stage: 'ready', on_hold: true, hold_note: 'Announce after the new teacher starts' });
    expect((await row(ids[0])).response).toBe('accepted');
    const history = await getHistory(ctx, { changeIds: [ids[0]] });
    expect(history[0].summary).toBe("Put Ann Able's call as Ward Organist on hold: Announce after the new teacher starts");
    expect(history[1].summary).toBe('Ann Able on Ward Organist: accepted, but hold');
  });

  it('still thinking stays in Schedule appointment, on hold, and needs a note', async () => {
    const [call] = await scheduled();
    await expectRule(recordResponse(ctx, { changeIds: [call], outcome: 'thinking', note: '' }), 'REQUIRED');
    await recordResponse(ctx, { changeIds: [call], outcome: 'thinking', note: 'Asked for a week' });
    expect(await row(call)).toMatchObject({ stage: 'schedule', on_hold: true, hold_note: 'Asked for a week', response: 'thinking' });
    // Once off hold the answer can be recorded.
    await takeOffHold(ctx, { changeIds: [call], note: 'Called back to say yes' });
    await recordResponse(ctx, { changeIds: [call], outcome: 'accepted' });
    expect(await row(call)).toMatchObject({ stage: 'ready', on_hold: false, response: 'accepted' });
  });

  it('declined works as before', async () => {
    const [call] = await scheduled();
    await recordResponse(ctx, { changeIds: [call], outcome: 'declined', reason: 'Away most Sundays' });
    expect(await row(call)).toMatchObject({ status: 'declined', on_hold: false });
  });
});

describe('migration 003: hold stops being a stage', () => {
  it('moves every change in the hold stage to its stage and on hold, keeping the note', async () => {
    const old = await emptyDb();
    // The database as it was before this migration.
    await old.query('create table schema_migrations (id text primary key, applied_at timestamptz not null default now())');
    for (const m of MIGRATIONS.filter((m) => m.id < '003')) {
      for (const stmt of splitStatements(m.sql)) await old.query(stmt);
      await old.query('insert into schema_migrations (id) values ($1)', [m.id]);
    }
    await old.query("insert into organizations (id, name) values ('o', 'Primary')");
    await old.query("insert into callings (id, organization_id, title) values ('c1', 'o', 'Pianist'), ('c2', 'o', 'Teacher'), ('c3', 'o', 'Chorister'), ('c4', 'o', 'Secretary')");
    await old.query("insert into people (id, name) values ('p1', 'Ida Ivey'), ('p2', 'Jon Jory'), ('p3', 'Kim Kerr'), ('p4', 'Lou Lark')");
    await old.query("insert into assignments (id, person_id, calling_id) values ('as2', 'p2', 'c2')");
    const insert = (id: string, kind: string, person: string, calling: string, stage: string, response: string | null, note: string, status = 'active') =>
      old.query(
        `insert into changes (id, kind, person_id, calling_id, assignment_id, group_id, stage, status, response, hold_note) values ($1, $2, $3, $4, $5, $1, $6, $7, $8, $9)`,
        [id, kind, person, calling, kind === 'release' ? 'as2' : null, stage, status, response, note],
      );
    await insert('thinking', 'call', 'p1', 'c1', 'hold', 'thinking', 'Asked for a week');
    await insert('accepted', 'call', 'p3', 'c3', 'hold', 'accepted', 'Announce in January');
    await insert('release', 'release', 'p2', 'c2', 'hold', null, 'Until a new teacher is ready');
    await insert('declined', 'call', 'p4', 'c4', 'hold', 'thinking', 'Thought it over', 'declined');
    await insert('other', 'call', 'p4', 'c1', 'record', 'accepted', '');

    expect((await migrate(old))[0]).toBe('003_on_hold_state');
    const rows = await old.query<{ id: string; stage: string; on_hold: boolean; hold_note: string }>('select id, stage, on_hold, hold_note from changes order by id');
    expect(rows).toEqual([
      { id: 'accepted', stage: 'ready', on_hold: true, hold_note: 'Announce in January' },
      { id: 'declined', stage: 'schedule', on_hold: false, hold_note: 'Thought it over' },
      { id: 'other', stage: 'record', on_hold: false, hold_note: '' },
      { id: 'release', stage: 'ready', on_hold: true, hold_note: 'Until a new teacher is ready' },
      { id: 'thinking', stage: 'schedule', on_hold: true, hold_note: 'Asked for a week' },
    ]);
    // hold is no longer an allowed stage.
    await expect(old.query("update changes set stage = 'hold' where id = 'other'")).rejects.toThrow();
    // The board reads the migrated data.
    const board = await getBoard(ctxOf(old));
    expect(board.changes.filter((c) => c.onHold).map((c) => c.holdNote).sort()).toEqual(['Announce in January', 'Asked for a week', 'Until a new teacher is ready']);
  });
});
