import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getArchive, getBoard, getPersonRecord } from '@/domain/board';
import { endAssignment, setAssignment } from '@/domain/directory';
import { advance, cancelChange, leaveVacant, moveChanges, openCalling, propose, putOnHold, recordResponse, releaseOnly, restoreOpening, selectProposal, takeOffHold, updateChange } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { ctxOf, expectRule, freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;
let a: Awaited<ReturnType<typeof tinyWard>>['a'];

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
});

const stageOf = async (id: string) => (await db.query<{ stage: string; status: string }>('select stage, status from changes where id = $1', [id]))[0];
const changesOf = (person: string) => db.query<{ id: string; kind: string; calling_id: string; stage: string; status: string }>('select * from changes where person_id = $1 order by kind, calling_id', [person]);

/** Proposes and selects; returns the ids of that person's own changes. */
async function select(person: string, calling: string, releaseAssignmentIds: string[] = []) {
  const p = await propose(ctx, { personId: person, callingId: calling, releaseAssignmentIds });
  const s = await selectProposal(ctx, p.id);
  const rows = await db.query<{ id: string; kind: string; person_id: string }>('select id, kind, person_id from changes where group_id = $1', [s.groupId]);
  return { proposalId: p.id, openingId: p.openingId, all: rows, own: rows.filter((r) => r.person_id === person).map((r) => r.id), call: rows.find((r) => r.kind === 'call')!.id };
}

describe('the two starting sections', () => {
  it('marks callings open, filled or shared', async () => {
    const board = await getBoard(ctx);
    const seat = (id: string) => board.callings.find((c) => c.id === id)!.seat;
    expect(seat('organist')).toBe('open');
    expect(seat('president')).toBe('filled');
    expect(seat('teacher')).toBe('shared');
    expect(board.callings.find((c) => c.id === 'teacher')!.holders.map((h) => h.name)).toEqual(['Ann Able', 'Cal Cross']);
  });

  it('lists people without a calling', async () => {
    const board = await getBoard(ctx);
    expect(board.peopleWithoutCalling.map((p) => p.name)).toEqual(['Dot Dunn', 'Eve Elm']);
  });

  it('collects several candidates on one open calling and shows them on the person too', async () => {
    await openCalling(ctx, { callingId: 'organist' });
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    await propose(ctx, { personId: 'eve', callingId: 'organist' });
    const board = await getBoard(ctx);
    expect(board.openings).toHaveLength(1);
    expect(board.openings[0].proposals.map((p) => p.name)).toEqual(['Dot Dunn', 'Eve Elm']);
    expect(board.peopleWithoutCalling.find((p) => p.id === 'dot')!.proposals[0].title).toBe('Ward Organist');
  });

  it('refuses a duplicate proposal and proposing someone for a calling they hold', async () => {
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    await expectRule(propose(ctx, { personId: 'dot', callingId: 'organist' }), 'DUPLICATE');
    await expectRule(propose(ctx, { personId: 'bea', callingId: 'president' }), 'ALREADY_SERVING');
  });

  it('leaves a calling vacant and brings it back', async () => {
    const { id } = await openCalling(ctx, { callingId: 'organist' });
    await leaveVacant(ctx, id);
    expect((await getBoard(ctx)).openings).toHaveLength(0);
    await restoreOpening(ctx, id);
    expect((await getBoard(ctx)).openings).toHaveLength(1);
  });
});

describe('selecting a candidate', () => {
  it('puts the call and the chosen releases in Pray to confirm', async () => {
    const s = await select('ann', 'organist', [a.annTeacher]);
    const rows = await changesOf('ann');
    expect(rows.map((r) => `${r.kind}:${r.calling_id}:${r.stage}`)).toEqual(['call:organist:pray', 'release:teacher:pray']);
    expect(s.own).toHaveLength(2);
    expect((await getBoard(ctx)).openings).toHaveLength(0);
  });

  it('adds the current holder`s release for a one-person calling, linked to the call', async () => {
    const s = await select('dot', 'president');
    const bea = await changesOf('bea');
    expect(bea).toHaveLength(1);
    expect(bea[0].kind).toBe('release');
    expect(s.all).toHaveLength(2);
    const board = await getBoard(ctx);
    expect(board.changes.find((c) => c.personId === 'dot')!.replaces).toBe('Bea Birch');
    expect(board.changes.find((c) => c.personId === 'bea')!.replacedBy).toBe('Dot Dunn');
  });

  it('does not release anyone for a shared calling', async () => {
    await select('dot', 'teacher');
    expect(await changesOf('ann')).toHaveLength(0);
    expect(await changesOf('cal')).toHaveLength(0);
  });

  it('refuses a second person for a one-person calling', async () => {
    await select('dot', 'organist');
    await expectRule(propose(ctx, { personId: 'eve', callingId: 'organist' }), 'IN_PROGRESS');
  });

  it('opens a one-person calling as soon as its holder`s release starts', async () => {
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    const board = await getBoard(ctx);
    expect(board.openings.map((o) => o.title)).toEqual(['Primary President']);
    expect(board.openings[0].opensWith).toBe('Bea Birch');
  });
});

describe('moving through the stages', () => {
  it('takes a call with a release from proposal to complete', async () => {
    const s = await select('ann', 'organist', [a.annTeacher]);
    const release = s.own.find((id) => id !== s.call)!;
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted', announceOn: '2026-12-06' });
    expect((await stageOf(s.call)).stage).toBe('ready');
    await moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' });
    await moveChanges(ctx, { changeIds: [s.call], stage: 'set_apart', leaderId: 'bishop' });
    await moveChanges(ctx, { changeIds: [release], stage: 'complete' });
    await moveChanges(ctx, { changeIds: [s.call], stage: 'complete' });
    expect(await stageOf(s.call)).toEqual({ stage: 'complete', status: 'done' });
    const board = await getBoard(ctx);
    const ann = board.people.find((p) => p.id === 'ann')!;
    expect(ann.callings.map((c) => c.title).sort()).toEqual(['Choir Member', 'Ward Organist']);
    expect(board.callings.find((c) => c.id === 'organist')!.seat).toBe('filled');
  });

  it('needs an assignee from the right group for schedule, record and set apart', async () => {
    const s = await select('dot', 'organist');
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'schedule' }), 'NEEDS_ASSIGNEE');
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'clerk' }), 'WRONG_GROUP');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'record' }), 'NEEDS_ASSIGNEE');
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'bishop' }), 'WRONG_GROUP');
    await moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' });
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'set_apart' }), 'NEEDS_ASSIGNEE');
  });

  it('goes forward one step at a time and backward freely', async () => {
    const s = await select('dot', 'organist');
    const err = await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' }), 'ONE_STEP');
    expect(err.message).toContain('Schedule appointment');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    await moveChanges(ctx, { changeIds: s.own, stage: 'pray' });
    expect((await stageOf(s.call)).stage).toBe('pray');
    // Going back before the visit clears the recorded answer.
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule' });
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'ready' }), 'NEEDS_RESPONSE');
  });

  it('will not announce someone who is still thinking', async () => {
    const s = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'thinking', note: 'Asked for a week' });
    expect((await stageOf(s.call)).stage).toBe('schedule');
    await takeOffHold(ctx, { changeIds: s.own, note: 'Called back' });
    await expectRule(moveChanges(ctx, { changeIds: s.own, stage: 'ready' }), 'THINKING');
    await expectRule(advance(ctx, { changeIds: s.own }), 'NEEDS_RESPONSE');
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    expect((await stageOf(s.call)).stage).toBe('ready');
  });

  it('never sets a release apart, and never completes a call that was not', async () => {
    const s = await select('ann', 'organist', [a.annTeacher]);
    const release = s.own.find((id) => id !== s.call)!;
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    await moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' });
    await expectRule(moveChanges(ctx, { changeIds: [release], stage: 'set_apart', leaderId: 'bishop' }), 'RELEASE_NO_SET_APART');
    await expectRule(moveChanges(ctx, { changeIds: [s.call], stage: 'complete' }), 'NEEDS_SET_APART');
  });

  it('advance picks each change`s own next step', async () => {
    const s = await select('ann', 'organist', [a.annTeacher]);
    const release = s.own.find((id) => id !== s.call)!;
    await advance(ctx, { changeIds: s.own, leaderId: 'bishop' });
    await expectRule(advance(ctx, { changeIds: [s.call] }), 'NEEDS_RESPONSE');
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    await advance(ctx, { changeIds: s.own, leaderId: 'clerk' });
    await advance(ctx, { changeIds: [release] });
    await advance(ctx, { changeIds: [s.call], leaderId: 'bishop' });
    expect((await stageOf(release)).stage).toBe('complete');
    expect((await stageOf(s.call)).stage).toBe('set_apart');
  });

  it('warns when a replacement gets ahead of the person being replaced', async () => {
    const s = await select('dot', 'president');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    const out = await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    expect(out.warnings).toEqual([]);
    const moved = await moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' });
    expect(moved.warnings[0]).toContain("Bea Birch's release");
  });

  it('flags a card whose assignee was cleared', async () => {
    const s = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await updateChange(ctx, s.call, { scheduleLeaderId: null });
    expect((await getBoard(ctx)).changes.find((c) => c.id === s.call)!.needsAssignee).toBe(true);
  });
});

describe('split and combine', () => {
  it('moving one change on its own splits the card; moving it back combines', async () => {
    const s = await select('ann', 'organist', [a.annTeacher]);
    const release = s.own.find((id) => id !== s.call)!;
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await moveChanges(ctx, { changeIds: [release], stage: 'ready' });
    const stages = () => getBoard(ctx).then((b) => b.changes.filter((c) => c.personId === 'ann').map((c) => c.stage).sort());
    expect(await stages()).toEqual(['ready', 'schedule']);
    await moveChanges(ctx, { changeIds: [release], stage: 'schedule' });
    expect(await stages()).toEqual(['schedule', 'schedule']);
  });
});

describe('a declined call', () => {
  it('returns the calling to open, blocks that person, notes the reason, and offers linked releases', async () => {
    await propose(ctx, { personId: 'eve', callingId: 'organist' });
    const s = await select('ann', 'organist', [a.annTeacher]);
    const release = s.own.find((id) => id !== s.call)!;
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await expectRule(recordResponse(ctx, { changeIds: s.own, outcome: 'declined' }), 'REQUIRED');
    await recordResponse(ctx, { changeIds: s.own, outcome: 'declined', reason: 'Away most Sundays', cancelChangeIds: [release] });

    expect((await stageOf(s.call)).status).toBe('declined');
    expect((await stageOf(release)).status).toBe('cancelled');
    const board = await getBoard(ctx);
    const opening = board.openings.find((o) => o.callingId === 'organist')!;
    expect(opening.proposals.map((p) => `${p.name}:${p.status}`).sort()).toEqual(['Ann Able:declined', 'Eve Elm:proposed']);
    await expectRule(propose(ctx, { personId: 'ann', callingId: 'organist' }), 'DECLINED_BEFORE');
    const record = await getPersonRecord(ctx, 'ann');
    expect(record.recordNotes[0].body).toContain('Away most Sundays');
    // The other candidate can now be selected.
    await selectProposal(ctx, opening.proposals.find((p) => p.status === 'proposed')!.id);
  });

  it('leaves a linked release alone unless asked, and says the holder`s release is still there', async () => {
    const s = await select('dot', 'president');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    const out = await recordResponse(ctx, { changeIds: s.own, outcome: 'declined', reason: 'Not now' });
    expect(out.warnings[0]).toContain("Bea Birch's release");
    expect((await changesOf('bea'))[0].status).toBe('active');
  });

  it('only a call can be declined', async () => {
    const r = await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    await moveChanges(ctx, { changeIds: r.changeIds, stage: 'schedule', leaderId: 'bishop' });
    await expectRule(recordResponse(ctx, { changeIds: r.changeIds, outcome: 'declined', reason: 'x' }), 'NO_CALL');
  });
});

describe('a release on its own', () => {
  it('runs from pray to complete without set apart and ends the calling', async () => {
    const r = await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    await moveChanges(ctx, { changeIds: r.changeIds, stage: 'schedule', leaderId: 'bishop' });
    await moveChanges(ctx, { changeIds: r.changeIds, stage: 'ready' });
    await moveChanges(ctx, { changeIds: r.changeIds, stage: 'record', leaderId: 'clerk' });
    await moveChanges(ctx, { changeIds: r.changeIds, stage: 'complete' });
    const ann = (await getBoard(ctx)).people.find((p) => p.id === 'ann')!;
    expect(ann.callings.map((c) => c.title)).toEqual(['Primary Teacher']);
  });

  it('refuses a second release of the same calling', async () => {
    await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    await expectRule(releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] }), 'IN_PROGRESS');
    await expectRule(endAssignment(ctx, a.annChoir), 'IN_PROGRESS');
  });
});

describe('complete and the archive', () => {
  async function completeDot() {
    const s = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds: s.own, outcome: 'accepted' });
    await moveChanges(ctx, { changeIds: s.own, stage: 'record', leaderId: 'clerk' });
    await moveChanges(ctx, { changeIds: s.own, stage: 'set_apart', leaderId: 'bishop' });
    await moveChanges(ctx, { changeIds: s.own, stage: 'complete' });
    return s;
  }

  it('keeps a completed change on the board for 7 days, then only in the archive', async () => {
    await completeDot();
    const day6 = await getBoard(ctxOf(db, 6));
    expect(day6.changes.filter((c) => c.stage === 'complete')).toHaveLength(1);
    expect(day6.changes[0].daysLeft).toBe(1);
    const day8 = await getBoard(ctxOf(db, 8));
    expect(day8.changes).toHaveLength(0);
    expect((await getArchive(ctxOf(db, 8), { q: 'organ' })).map((r) => r.personName)).toEqual(['Dot Dunn']);
    expect(await getArchive(ctxOf(db, 8), { kind: 'release' })).toHaveLength(0);
  });

  it('moving a completed call back undoes it', async () => {
    const s = await completeDot();
    await moveChanges(ctx, { changeIds: s.own, stage: 'set_apart' });
    const board = await getBoard(ctx);
    expect(board.callings.find((c) => c.id === 'organist')!.seat).toBe('open');
    expect(board.changes.find((c) => c.id === s.call)!.status).toBe('active');
  });
});

describe('cancelling and direct edits', () => {
  it('cancelling a call puts the candidate and the calling back', async () => {
    const s = await select('dot', 'organist');
    await cancelChange(ctx, s.call);
    const board = await getBoard(ctx);
    expect(board.changes).toHaveLength(0);
    expect(board.openings[0].proposals[0]).toMatchObject({ name: 'Dot Dunn', status: 'proposed' });
  });

  it('will not record a second holder of a one-person calling', async () => {
    await expectRule(setAssignment(ctx, { personId: 'dot', callingId: 'president' }), 'SEAT_TAKEN');
  });

  it('writes history with the actor', async () => {
    const s = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds: s.own, stage: 'schedule', leaderId: 'bishop' });
    const rows = await db.query<{ actor: string; summary: string }>('select actor, summary from events where change_id = $1 order by id', [s.call]);
    expect(rows.map((r) => r.actor)).toEqual(['Tester', 'Tester']);
    expect(rows[1].summary).toBe("Moved Dot Dunn's call as Ward Organist from Pray to confirm to Schedule appointment");
  });
});
