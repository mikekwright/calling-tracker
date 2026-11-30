// Adding and removing callings, and suggested releases for shared callings (WD-CALL-33).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getBoard, getDirectory } from '@/domain/board';
import { createCalling, endAssignment, removeCalling, restoreCalling, updateCalling } from '@/domain/directory';
import { cancelChange, leaveVacant, openCalling, propose, releaseOnly, selectProposal, withdrawProposal } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { expectRule, freshDb, tinyWard } from './helpers';

let db: Db;
let ctx: Ctx;
let a: Awaited<ReturnType<typeof tinyWard>>['a'];

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
});

const eventsFor = (callingId: string) => db.query<{ action: string; actor: string; summary: string }>('select action, actor, summary from events where calling_id = $1 order by id', [callingId]);
const openTitles = async () => (await getBoard(ctx)).openings.map((o) => o.title);

describe('adding a calling', () => {
  it('adds it to an existing organization and puts it in Open callings', async () => {
    const c = await createCalling(ctx, { organizationId: 'primary', title: 'Nursery Leader', multiple: true });
    const board = await getBoard(ctx);
    expect(board.callings.find((x) => x.id === c.id)).toMatchObject({ title: 'Nursery Leader', organization: 'Primary', multiple: true, seat: 'open' });
    expect(board.openings.map((o) => o.title)).toEqual(['Nursery Leader']);
    expect((await eventsFor(c.id)).map((e) => `${e.action}:${e.actor}`)).toEqual(['calling.add:Tester', 'opening.open:Tester']);
  });

  it('makes a new organization when one is typed, and reuses one with the same name', async () => {
    const c = await createCalling(ctx, { organizationName: 'Sunday School', title: 'Sunday School Teacher', multiple: true });
    const again = await createCalling(ctx, { organizationName: 'sunday school', title: 'Sunday School President' });
    expect(again.organizationId).toBe(c.organizationId);
    expect((await getDirectory(ctx)).organizations.filter((o) => o.name === 'Sunday School')).toHaveLength(1);
  });

  it('refuses a title the organization already has, and says where a removed one is', async () => {
    await expectRule(createCalling(ctx, { organizationId: 'music', title: 'ward organist' }), 'DUPLICATE');
    await endAssignment(ctx, a.annChoir);
    await removeCalling(ctx, 'choir');
    const err = await expectRule(createCalling(ctx, { organizationId: 'music', title: 'Choir Member' }), 'DUPLICATE');
    expect(err.message).toContain('Show removed');
  });

  it('needs a title and an organization', async () => {
    await expectRule(createCalling(ctx, { organizationId: 'music', title: '  ' }), 'REQUIRED');
    await expectRule(createCalling(ctx, { title: 'Librarian' }), 'REQUIRED');
  });
});

describe('removing a calling', () => {
  it('is refused while someone serves in it, with what to do first', async () => {
    const err = await expectRule(removeCalling(ctx, 'president'), 'IN_USE');
    expect(err.message).toBe('Bea Birch serves as Primary President. Release Bea Birch, or record that they no longer serve, before removing it.');
    const many = await expectRule(removeCalling(ctx, 'teacher'), 'IN_USE');
    expect(many.message).toContain('2 people serve as Primary Teacher');
  });

  it('is refused while a call or a release for it is on the board', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'organist' });
    const { changeIds } = await selectProposal(ctx, p.id);
    const err = await expectRule(removeCalling(ctx, 'organist'), 'IN_USE');
    expect(err.message).toBe("Dot Dunn's call as Ward Organist is on the board. Finish or cancel it before removing the calling.");
    await cancelChange(ctx, changeIds[0]);
    await withdrawProposal(ctx, p.id);
    await removeCalling(ctx, 'organist');

    // A release on the board for a calling nobody else holds: the holder still serves, so that is said first.
    await releaseOnly(ctx, { personId: 'bea', assignmentIds: [a.beaPresident] });
    expect((await expectRule(removeCalling(ctx, 'president'), 'IN_USE')).message).toContain('Bea Birch serves');
  });

  it('is refused while someone is a candidate', async () => {
    await propose(ctx, { personId: 'eve', callingId: 'organist' });
    const err = await expectRule(removeCalling(ctx, 'organist'), 'IN_USE');
    expect(err.message).toBe('Eve Elm is a candidate for Ward Organist. Remove the candidate first.');
  });

  it('closes the opening of an empty open calling and hides it everywhere', async () => {
    await openCalling(ctx, { callingId: 'organist' });
    expect(await openTitles()).toEqual(['Ward Organist']);
    await removeCalling(ctx, 'organist');
    const board = await getBoard(ctx);
    expect(board.openings).toHaveLength(0);
    expect(board.callings.map((c) => c.id)).not.toContain('organist');
    const dir = await getDirectory(ctx);
    expect(dir.callings.find((c) => c.id === 'organist')!.active).toBe(false);
    expect(dir.vacant).toHaveLength(0);
    await expectRule(propose(ctx, { personId: 'eve', callingId: 'organist' }), 'NOT_FOUND');
    expect((await eventsFor('organist')).at(-1)).toMatchObject({ action: 'calling.remove', actor: 'Tester', summary: 'Removed calling Ward Organist' });
  });

  it('also closes a calling left vacant', async () => {
    const { id } = await openCalling(ctx, { callingId: 'organist' });
    await leaveVacant(ctx, id);
    await removeCalling(ctx, 'organist');
    expect((await getDirectory(ctx)).vacant).toHaveLength(0);
  });

  it('goes through the same rules when the active flag is edited', async () => {
    await expectRule(updateCalling(ctx, 'president', { active: false }), 'IN_USE');
    await updateCalling(ctx, 'organist', { active: false });
    expect((await getDirectory(ctx)).callings.find((c) => c.id === 'organist')!.active).toBe(false);
  });
});

describe('bringing a calling back', () => {
  it('makes it active again and puts it back in Open callings when nobody serves', async () => {
    await openCalling(ctx, { callingId: 'organist' });
    await removeCalling(ctx, 'organist');
    await restoreCalling(ctx, 'organist');
    expect(await openTitles()).toEqual(['Ward Organist']);
    expect((await getBoard(ctx)).callings.map((c) => c.id)).toContain('organist');
    expect((await eventsFor('organist')).map((e) => e.action).slice(-2)).toEqual(['calling.restore', 'opening.open']);
    await expectRule(restoreCalling(ctx, 'organist'), 'NOT_REMOVED');
  });

  it('refuses a calling that was not removed, and removing one twice', async () => {
    await expectRule(restoreCalling(ctx, 'president'), 'NOT_REMOVED');
    await removeCalling(ctx, 'organist');
    await expectRule(removeCalling(ctx, 'organist'), 'ALREADY_REMOVED');
  });
});

describe('a shared calling suggests releasing someone already serving', () => {
  it('starts the other holder`s release as its own change, not tied to the call', async () => {
    // Ann and Cal teach now. Dot is proposed, and Cal's release is ticked.
    const p = await propose(ctx, { personId: 'dot', callingId: 'teacher', releaseAssignmentIds: [a.calTeacher] });
    const s = await selectProposal(ctx, p.id);
    const rows = await db.query<{ id: string; kind: string; person_id: string; group_id: string; stage: string }>("select * from changes where status = 'active' order by kind");
    expect(rows.map((r) => `${r.kind}:${r.person_id}:${r.stage}`)).toEqual(['call:dot:pray', 'release:cal:pray']);
    const [callRow, release] = rows;
    expect(release.group_id).not.toBe(callRow.group_id);
    expect(s.changeIds).toContain(release.id);

    // The board shows them as unrelated: no replaces / replaced by, separate groups.
    const board = await getBoard(ctx);
    const calOnBoard = board.changes.find((c) => c.personId === 'cal')!;
    const dotOnBoard = board.changes.find((c) => c.personId === 'dot')!;
    expect(calOnBoard.replacedBy).toBeNull();
    expect(dotOnBoard.replaces).toBeNull();
    expect(calOnBoard.groupId).not.toBe(dotOnBoard.groupId);

    // Cancelling the call leaves Cal's release on the board: it moves on its own.
    await cancelChange(ctx, callRow.id);
    expect((await db.query<{ status: string }>('select status from changes where id = $1', [release.id]))[0].status).toBe('active');
  });

  it('keeps the candidate`s own releases with the call', async () => {
    // Bea is proposed for Choir Member: her own presidency is released with the call; Ann's choir seat on its own.
    const p = await propose(ctx, { personId: 'bea', callingId: 'choir', releaseAssignmentIds: [a.beaPresident, a.annChoir] });
    const s = await selectProposal(ctx, p.id);
    const rows = await db.query<{ person_id: string; kind: string; group_id: string }>("select person_id, kind, group_id from changes where status = 'active' order by person_id, kind");
    expect(rows.map((r) => `${r.person_id}:${r.kind}:${r.group_id === s.groupId ? 'with call' : 'own card'}`)).toEqual(['ann:release:own card', 'bea:call:with call', 'bea:release:with call']);
  });

  it('only for holders of the same shared calling', async () => {
    // Bea holds the one-person presidency: her release comes with the call anyway, never as a suggestion.
    await expectRule(propose(ctx, { personId: 'dot', callingId: 'president', releaseAssignmentIds: [a.beaPresident] }), 'BAD_RELEASE');
    // Ann's choir seat is not part of Primary Teacher.
    await expectRule(propose(ctx, { personId: 'dot', callingId: 'teacher', releaseAssignmentIds: [a.annChoir] }), 'BAD_RELEASE');
  });

  it('is not ticked unless asked: proposing without it releases nobody', async () => {
    const p = await propose(ctx, { personId: 'dot', callingId: 'teacher' });
    await selectProposal(ctx, p.id);
    expect(await db.query("select id from changes where kind = 'release'")).toHaveLength(0);
  });
});
