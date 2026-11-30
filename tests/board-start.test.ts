// The board's start section (WD-CALL-40): the read model's additions for proposal cards, and the
// pure rules for their wording and choices (src/app/(app)/board/start.ts).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getBoard } from '@/domain/board';
import { setAssignment } from '@/domain/directory';
import { leaveVacant, moveChanges, openCalling, propose, recordResponse, releaseOnly, selectProposal } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { addCallingOptions, daysBetween, memberCallingOptions, monthYear, nameOptions, orderOpenings, recentCallings, recentWarning, releaseChoices, releaseDoneText, releaseLine, releasePeopleOptions, servedFor, startBlock } from '@/app/(app)/board/start';
import { freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;
let a: Awaited<ReturnType<typeof tinyWard>>['a'];

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
  // Today is 2026-12-01 (helpers NOW). Ann's teacher calling is recent; her choir calling is not.
  await db.query("update assignments set started_on = '2026-08-01' where id = $1", [a.annTeacher]);
  await db.query("update assignments set started_on = '2020-03-15' where id = $1", [a.annChoir]);
  await db.query("update assignments set started_on = '2023-08-20' where id = $1", [a.beaPresident]);
});

const board = () => getBoard(ctx);
const openingFor = async (callingId: string) => (await board()).openings.find((o) => o.callingId === callingId)!;

describe('read model for proposal cards', () => {
  it("lists each proposed person's current callings with their start dates", async () => {
    await propose(ctx, { personId: 'ann', callingId: 'organist' });
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    const o = await openingFor('organist');
    const ann = o.proposals.find((p) => p.personId === 'ann')!;
    expect(ann.callingsNow.map((c) => [c.title, c.since]).sort()).toEqual([
      ['Choir Member', '2020-03-15'],
      ['Primary Teacher', '2026-08-01'],
    ]);
    expect(ann.callingsNow.every((c) => c.releasing === false)).toBe(true);
    expect(o.proposals.find((p) => p.personId === 'dot')!.callingsNow).toEqual([]);
  });

  it('says whether a calling is distinct, with who serves in it now and since when', async () => {
    await propose(ctx, { personId: 'dot', callingId: 'president' });
    await propose(ctx, { personId: 'dot', callingId: 'teacher' });
    const president = await openingFor('president');
    expect(president.distinct).toBe(true);
    expect(president.holders.map((h) => [h.name, h.since, h.releasing])).toEqual([['Bea Birch', '2023-08-20', false]]);
    expect((await openingFor('teacher')).distinct).toBe(false);
  });

  it('marks a dismissed calling, so Add calling can bring it back', async () => {
    const { id } = await openCalling(ctx, { callingId: 'organist' });
    expect((await board()).callings.find((c) => c.id === 'organist')!.dismissedOpeningId).toBeNull();
    await leaveVacant(ctx, id);
    const b = await board();
    expect(b.openings.some((o) => o.callingId === 'organist')).toBe(false);
    expect(b.callings.find((c) => c.id === 'organist')!.dismissedOpeningId).toBe(id);
  });
});

describe('proposal card wording', () => {
  it('requires a release only for a distinct calling with someone serving who is not already being released', async () => {
    await propose(ctx, { personId: 'dot', callingId: 'president' });
    await propose(ctx, { personId: 'dot', callingId: 'teacher' });
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    expect(releaseLine(await openingFor('president'))).toEqual({ required: true, text: 'Release required: Bea Birch (since Aug 2023)' });
    expect(releaseLine(await openingFor('teacher'))).toEqual({ required: false, text: 'A person is needed' });
    expect(releaseLine(await openingFor('organist'))).toEqual({ required: false, text: 'Nobody serves in it now' });
  });

  it("says when the holder's release is already on the board", () => {
    expect(releaseLine({ distinct: true, holders: [{ assignmentId: 'x', personId: 'p', name: 'Karen Shaw', since: '2023-08-01', releasing: true }] }).text).toBe("Karen Shaw's release is on the board");
    expect(releaseLine({ distinct: true, holders: [{ assignmentId: 'x', personId: 'p', name: 'Karen Shaw', since: null, releasing: false }] }).text).toBe('Release required: Karen Shaw');
  });

  it('cannot start without a proposed name', async () => {
    const { id } = await openCalling(ctx, { callingId: 'organist' });
    expect(startBlock(await openingFor('organist'))).toBe('Add a name to start');
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    expect(startBlock((await board()).openings.find((o) => o.id === id)!)).toBeNull();
  });

  it('puts a calling back after a decline first', () => {
    const plain = { id: 'a', proposals: [] };
    const back = { id: 'b', proposals: [{ status: 'declined' }] } as never;
    expect(orderOpenings([plain, back] as never[]).map((o: { id: string }) => o.id)).toEqual(['b', 'a']);
  });
});

describe('recent-calling warning', () => {
  it('counts days and says how long someone has served', () => {
    expect(daysBetween('2026-08-01', '2026-12-01')).toBe(122);
    expect(daysBetween(null, '2026-12-01')).toBeNull();
    expect(daysBetween('someday', '2026-12-01')).toBeNull();
    expect(servedFor(1)).toBe('1 day');
    expect(servedFor(20)).toBe('2 weeks');
    expect(servedFor(122)).toBe('4 months');
    expect(servedFor(400)).toBe('1 year');
    expect(monthYear('2023-08-20')).toBe('Aug 2023');
  });

  it('warns about callings started less than a year ago, and not about older or undated ones', () => {
    const callings = [
      { title: 'Choir Member', since: '2020-03-15' },
      { title: 'Primary Teacher', since: '2026-08-01' },
      { title: 'Usher', since: null },
      { title: 'Greeter', since: '2025-12-02' },
    ];
    expect(recentCallings(callings, '2026-12-01').map((c) => c.text)).toEqual(['Primary Teacher, 4 months', 'Greeter, 11 months']);
    expect(recentCallings([{ title: 'Greeter', since: '2025-12-01' }], '2026-12-01')).toEqual([]);
    expect(recentWarning('Ann Able', callings, '2026-12-01')).toBe('Ann Able has served a short time in callings: Primary Teacher, 4 months; Greeter, 11 months.');
    expect(recentWarning('Dot Dunn', [], '2026-12-01')).toBeNull();
  });
});

describe('add a name', () => {
  it('leaves out people already proposed, who declined, who serve in it or are being called to it, and flags recent callings', async () => {
    await propose(ctx, { personId: 'eve', callingId: 'teacher' });
    const o = await openingFor('teacher');
    const b = await board();
    const options = nameOptions(b, o);
    // Ann and Cal serve as teachers; Eve is proposed.
    expect(options.map((x) => x.id)).toEqual(['bea', 'dot']);
    const forOrganist = nameOptions(b, { callingId: 'organist', holders: [], proposals: [] });
    const ann = forOrganist.find((x) => x.id === 'ann')!;
    expect(ann.warn).toBe(true);
    expect(ann.hint).toBe('Recent: Primary Teacher, 4 months');
    expect(forOrganist.find((x) => x.id === 'bea')).toMatchObject({ warn: false, hint: 'Primary President' });
    expect(forOrganist.find((x) => x.id === 'dot')).toMatchObject({ warn: false, hint: 'No calling' });
  });

  it('leaves out someone being called to that calling', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'teacher' });
    await selectProposal(ctx, p.id);
    await propose(ctx, { personId: 'eve', callingId: 'teacher' });
    const b = await board();
    expect(nameOptions(b, await openingFor('teacher')).map((x) => x.id)).not.toContain('dot');
  });
});

describe('add calling', () => {
  it('offers active callings not in Proposals, includes dismissed ones, and leaves out a distinct calling someone is being called to', async () => {
    const { id } = await openCalling(ctx, { callingId: 'organist' });
    await leaveVacant(ctx, id);
    const p = await propose(ctx, { personId: 'dot', callingId: 'president' });
    await selectProposal(ctx, p.id);
    await propose(ctx, { personId: 'eve', callingId: 'choir' });
    const options = addCallingOptions(await board());
    expect(options.map((o) => o.id)).toEqual(['teacher', 'organist']);
    expect(options[0]).toMatchObject({ dismissedOpeningId: null, hint: 'Primary · 2 serving' });
    expect(options[1]).toMatchObject({ dismissedOpeningId: id, hint: 'Music · Dismissed' });
  });

  it('a new assignment start date flows through to the warning', async () => {
    await setAssignment(ctx, { personId: 'dot', callingId: 'choir', startedOn: '2026-11-20' });
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    const dot = (await openingFor('organist')).proposals[0];
    expect(recentCallings(dot.callingsNow, (await board()).today).map((c) => c.text)).toEqual(['Choir Member, 11 days']);
  });
});

describe('Members in need: callings to propose for (WD-CALL-41)', () => {
  it('offers the callings in Proposals and the dismissed ones, saying which is which', async () => {
    await openCalling(ctx, { callingId: 'organist' });
    const { id } = await openCalling(ctx, { callingId: 'choir' });
    await leaveVacant(ctx, id);
    const options = memberCallingOptions(await board(), 'dot');
    expect(options.map((o) => [o.label, o.dismissedOpeningId])).toEqual([
      ['Choir Member', id],
      ['Ward Organist', null],
    ]);
    expect(options[0].hint).toContain('Dismissed');
    expect(options[1].hint).toContain('In Proposals');
  });

  it('leaves out a calling the person declined', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
    const { changeIds } = await selectProposal(ctx, p.id);
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds, outcome: 'declined', reason: 'Not now' });
    const b = await board();
    expect(b.openings.map((o) => o.callingId)).toEqual(['organist']);
    expect(memberCallingOptions(b, 'dot')).toEqual([]);
    expect(memberCallingOptions(b, 'eve').map((o) => o.label)).toEqual(['Ward Organist']);
  });
});

describe('Create release (WD-CALL-41)', () => {
  it('offers people with a calling to release, and their callings with how long they have served', async () => {
    const b = await board();
    expect(releasePeopleOptions(b).map((o) => o.label)).toEqual(['Ann Able', 'Bea Birch', 'Cal Cross']);
    expect(releaseChoices(b, 'ann').map((c) => [c.title, c.hint, c.disabled])).toEqual([
      ['Choir Member', 'Since Mar 2020 (6 years)', false],
      ['Primary Teacher', 'Since Aug 2026 (4 months)', false],
    ]);
  });

  it('cannot choose a release already on the board, and leaves out someone with nothing left to release', async () => {
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    const b = await board();
    expect(releasePeopleOptions(b).map((o) => o.label)).toEqual(['Ann Able', 'Cal Cross']);
    expect(releaseChoices(b, 'ann').map((c) => [c.title, c.disabled])).toEqual([
      ['Choir Member', true],
      ['Primary Teacher', false],
    ]);
  });

  it('says the calling went into Proposals only when the server puts it there', async () => {
    const b = await board();
    expect(releaseDoneText(b, 'Bea Birch', { callingId: 'president', title: 'Primary President' })).toBe("Bea Birch's release as Primary President is in Pray to confirm. Primary President is in Proposals.");
    expect(releaseDoneText(b, 'Ann Able', { callingId: 'choir', title: 'Choir Member' })).toBe("Ann Able's release as Choir Member is in Pray to confirm.");
    await openCalling(ctx, { callingId: 'president' });
    expect(releaseDoneText(await board(), 'Bea Birch', { callingId: 'president', title: 'Primary President' })).toBe("Bea Birch's release as Primary President is in Pray to confirm.");
  });
});
