// WD-CALL-41: Members in need leaves out anyone with an open proposal, and a release of a calling
// nobody is being called to puts that calling in Proposals by itself.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getBoard } from '@/domain/board';
import { hidePerson } from '@/domain/directory';
import { cancelChange, leaveVacant, moveChanges, openCalling, propose, recordResponse, releaseOnly, selectProposal, withdrawProposal } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;
let a: Awaited<ReturnType<typeof tinyWard>>['a'];

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
});

const needIds = async () => (await getBoard(ctx)).peopleWithoutCalling.map((p) => p.id);
const openTitles = async () => (await getBoard(ctx)).openings.map((o) => o.title);

describe('Members in need', () => {
  it('leaves out a person once they are proposed, and lists them again when the proposal is removed', async () => {
    expect(await needIds()).toEqual(['dot', 'eve']);
    const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
    expect(await needIds()).toEqual(['eve']);
    const board = await getBoard(ctx);
    expect(board.openings.find((o) => o.callingId === 'organist')!.proposals.map((x) => x.personId)).toEqual(['dot']);
    await withdrawProposal(ctx, p.id);
    expect(await needIds()).toEqual(['dot', 'eve']);
  });

  it('lists a person again after declining, since a declined name is not an open proposal', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
    const { changeIds } = await selectProposal(ctx, p.id);
    expect(await needIds()).toEqual(['eve']);
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    await recordResponse(ctx, { changeIds, outcome: 'declined', reason: 'Not now' });
    expect(await needIds()).toEqual(['dot', 'eve']);
  });

  it('counts neither hidden nor proposed people', async () => {
    await propose(ctx, { personId: 'dot', callingId: 'organist' });
    await hidePerson(ctx, 'eve', { note: 'Away for the winter' });
    expect(await needIds()).toEqual([]);
  });
});

describe('a release puts its calling in Proposals', () => {
  it('adds a one-person calling nobody is being called to, with an event', async () => {
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    expect(await openTitles()).toEqual(['Primary President']);
    const events = await db.query<{ summary: string }>("select summary from events where action = 'opening.open'");
    expect(events.map((e) => e.summary)).toEqual(['Added Primary President to Proposals because of a release']);
  });

  it('does not add a shared calling', async () => {
    await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annChoir] });
    expect(await openTitles()).toEqual([]);
  });

  it('does not add it twice when it is already in Proposals, and keeps its names', async () => {
    await propose(ctx, { personId: 'dot', callingId: 'president' });
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    const board = await getBoard(ctx);
    expect(board.openings.map((o) => o.title)).toEqual(['Primary President']);
    expect(board.openings[0].proposals.map((p) => p.personId)).toEqual(['dot']);
  });

  it('brings a dismissed calling back instead of adding a second one', async () => {
    const { id } = await openCalling(ctx, { callingId: 'president' });
    await leaveVacant(ctx, id);
    expect(await openTitles()).toEqual([]);
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    const board = await getBoard(ctx);
    expect(board.openings.map((o) => o.id)).toEqual([id]);
    expect(board.callings.find((c) => c.id === 'president')!.dismissedOpeningId).toBeNull();
    const rows = await db.query<{ status: string }>("select status from openings where calling_id = 'president'");
    expect(rows.map((r) => r.status)).toEqual(['open']);
  });

  it('takes the added calling away again when the release is cancelled and nobody was proposed', async () => {
    const { changeIds } = await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    expect(await openTitles()).toEqual(['Primary President']);
    await cancelChange(ctx, changeIds[0]);
    expect(await openTitles()).toEqual([]);
  });
});
