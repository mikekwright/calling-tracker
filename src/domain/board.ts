// Read side: everything the screens need, assembled from a handful of queries.
import { one } from './directory';
import { COMPLETE_DAYS, STAGE_NAMES, STAGES, nextStageName } from './stages';
import { nextStage } from './workflow';
import type { ChangeRow, Ctx, Seat, Stage } from './types';

export interface Holder {
  assignmentId: string;
  personId: string;
  name: string;
  since: string | null;
  /** true when this person's release is already on the board */
  releasing: boolean;
}

const DAY = 24 * 60 * 60 * 1000;

export async function getVersion(ctx: Ctx): Promise<number> {
  return Number((await ctx.db.query<{ v: number }>('select coalesce(max(id), 0) as v from events'))[0].v);
}

async function directory(ctx: Ctx) {
  const { db } = ctx;
  const [orgs, callings, people, assignments, leaders] = await Promise.all([
    db.query('select * from organizations order by sort, name'),
    db.query('select c.*, o.name as organization from callings c join organizations o on o.id = c.organization_id order by o.sort, o.name, c.title'),
    db.query('select * from people order by name'),
    db.query('select * from assignments where ended_on is null'),
    db.query('select * from leaders order by name'),
  ]);
  return { orgs, callings, people, assignments, leaders };
}

export async function getBoard(ctx: Ctx) {
  const { db } = ctx;
  const d = await directory(ctx);
  const cutoff = new Date(ctx.now.getTime() - COMPLETE_DAYS * DAY);
  const [changes, openings, proposals, dismissed] = await Promise.all([
    db.query<ChangeRow>("select * from changes where status = 'active' or (status = 'done' and completed_at > $1) order by stage_since, created_at", [cutoff]),
    db.query("select * from openings where status = 'open' order by created_at"),
    db.query("select pr.* from proposals pr join openings o on o.id = pr.opening_id where o.status = 'open' and pr.status in ('proposed', 'declined') order by pr.created_at"),
    // Dismissed callings (openings left vacant): Add calling brings one back. The latest per calling.
    db.query("select id, calling_id from openings where status = 'vacant' order by updated_at"),
  ]);
  const dismissedOpening = new Map(dismissed.map((o) => [o.calling_id as string, o.id as string]));

  const personById = new Map(d.people.map((p) => [p.id, p]));
  const callingById = new Map(d.callings.map((c) => [c.id, c]));
  const leaderById = new Map(d.leaders.map((l) => [l.id, l]));
  const releasing = new Set(changes.filter((c) => c.kind === 'release' && c.status === 'active').map((c) => c.assignment_id));
  const holdersOf = new Map<string, Holder[]>();
  const callingsOf = new Map<string, { assignmentId: string; callingId: string; title: string; since: string | null; releasing: boolean }[]>();
  for (const a of d.assignments) {
    const person = personById.get(a.person_id);
    const calling = callingById.get(a.calling_id);
    if (!person || !calling) continue;
    const isReleasing = releasing.has(a.id);
    holdersOf.set(a.calling_id, [...(holdersOf.get(a.calling_id) ?? []), { assignmentId: a.id, personId: a.person_id, name: person.name, since: a.started_on, releasing: isReleasing }]);
    callingsOf.set(a.person_id, [...(callingsOf.get(a.person_id) ?? []), { assignmentId: a.id, callingId: a.calling_id, title: calling.title, since: a.started_on, releasing: isReleasing }]);
  }
  const seatOf = (callingId: string): Seat => {
    const n = holdersOf.get(callingId)?.length ?? 0;
    return n === 0 ? 'open' : callingById.get(callingId)?.multiple ? 'shared' : 'filled';
  };
  const leader = (id: string | null) => {
    const l = id ? leaderById.get(id) : undefined;
    return l ? { id: l.id as string, name: l.name as string } : null;
  };
  /** People with an open proposal (status proposed) on any calling in Proposals. */
  const proposed = new Set<string>();

  const openingList = openings.map((o) => {
    const calling = callingById.get(o.calling_id);
    const hs = holdersOf.get(o.calling_id) ?? [];
    const list = proposals
      .filter((p) => p.opening_id === o.id)
      .map((p) => ({
        id: p.id as string,
        personId: p.person_id as string,
        name: personById.get(p.person_id)?.name as string,
        status: p.status as 'proposed' | 'declined',
        declineReason: p.decline_reason as string,
        releaseAssignmentIds: JSON.parse(p.release_assignment_ids || '[]') as string[],
        currentCallings: (callingsOf.get(p.person_id) ?? []).map((c) => c.title),
        /** What this person serves in now, with when each started, for the recent-calling warning. */
        callingsNow: (callingsOf.get(p.person_id) ?? []).map((c) => ({ assignmentId: c.assignmentId, callingId: c.callingId, title: c.title, since: c.since, releasing: c.releasing })),
      }));
    for (const p of list) if (p.status === 'proposed') proposed.add(p.personId);
    return {
      id: o.id as string,
      callingId: o.calling_id as string,
      title: calling?.title as string,
      organization: calling?.organization as string,
      multiple: !!calling?.multiple,
      /** Only one person serves in it at a time; calling someone new needs the holder's release. */
      distinct: !calling?.multiple,
      seat: seatOf(o.calling_id),
      holders: hs,
      /** set when a one-person calling opens only once its holder is released */
      opensWith: !calling?.multiple && hs.length === 1 && hs[0].releasing ? hs[0].name : null,
      note: o.note as string,
      createdAt: o.created_at as Date,
      proposals: list,
    };
  });

  const beingCalled = new Set(changes.filter((c) => c.kind === 'call' && c.status === 'active').map((c) => c.person_id));
  // Members in need: active people with no calling, no call on the board, not hidden, and not
  // proposed for anything (someone proposed is shown on that proposal card instead).
  const peopleWithoutCalling = d.people
    .filter((p) => p.active && !p.hidden_from_need && !(callingsOf.get(p.id)?.length) && !beingCalled.has(p.id) && !proposed.has(p.id))
    .map((p) => ({ id: p.id as string, name: p.name as string, notes: p.notes as string }));

  const changeList = changes.map((c) => {
    const calling = callingById.get(c.calling_id);
    const person = personById.get(c.person_id);
    // Who this call replaces, or who replaces this release, for one-person callings.
    let replaces: string | null = null;
    let replacedBy: string | null = null;
    if (calling && !calling.multiple) {
      if (c.kind === 'call') replaces = (holdersOf.get(c.calling_id) ?? []).filter((h) => h.personId !== c.person_id).map((h) => h.name)[0] ?? null;
      else replacedBy = changes.filter((x) => x.kind === 'call' && x.status === 'active' && x.calling_id === c.calling_id).map((x) => personById.get(x.person_id)?.name)[0] ?? null;
    }
    const needsAssignee = c.status === 'active' && ((c.stage === 'schedule' && !c.schedule_leader_id) || (c.stage === 'record' && !c.record_leader_id) || (c.stage === 'set_apart' && !c.set_apart_leader_id));
    // A change on hold has no next step until it is taken off hold.
    const next = c.status === 'active' && !c.on_hold ? nextStage(c) : null;
    return {
      id: c.id,
      kind: c.kind,
      personId: c.person_id,
      personName: person?.name as string,
      callingId: c.calling_id,
      callingTitle: calling?.title as string,
      organization: calling?.organization as string,
      groupId: c.group_id,
      stage: c.stage,
      status: c.status,
      response: c.response,
      onHold: !!c.on_hold,
      /** the current hold note; empty when the change is not on hold */
      holdNote: c.on_hold ? c.hold_note : '',
      scheduleLeader: leader(c.schedule_leader_id),
      recordLeader: leader(c.record_leader_id),
      setApartLeader: leader(c.set_apart_leader_id),
      appointmentAt: c.appointment_at,
      announceOn: c.announce_on,
      note: c.note,
      stageSince: c.stage_since,
      daysInStage: Math.max(0, Math.floor((ctx.now.getTime() - new Date(c.stage_since).getTime()) / DAY)),
      daysLeft: c.completed_at ? Math.max(0, COMPLETE_DAYS - Math.floor((ctx.now.getTime() - new Date(c.completed_at).getTime()) / DAY)) : null,
      replaces,
      replacedBy,
      needsAssignee,
      nextStage: next,
      nextStageName: next ? nextStageName(next) : null,
    };
  });

  return {
    version: await getVersion(ctx),
    today: ctx.now.toISOString().slice(0, 10),
    stages: STAGES.map((id) => ({ id, name: STAGE_NAMES[id] })),
    completeDays: COMPLETE_DAYS,
    leaders: d.leaders.filter((l) => l.active).map((l) => ({ id: l.id as string, name: l.name as string, group: l.grp as 'calling' | 'recording' })),
    openings: openingList,
    peopleWithoutCalling,
    changes: changeList,
    organizations: d.orgs.map((o) => ({ id: o.id as string, name: o.name as string })),
    callings: d.callings.filter((c) => c.active).map((c) => ({ id: c.id as string, title: c.title as string, organization: c.organization as string, multiple: !!c.multiple, seat: seatOf(c.id), holders: holdersOf.get(c.id) ?? [], dismissedOpeningId: dismissedOpening.get(c.id) ?? null })),
    people: d.people.filter((p) => p.active).map((p) => ({ id: p.id as string, name: p.name as string, callings: callingsOf.get(p.id) ?? [] })),
  };
}

export type Board = Awaited<ReturnType<typeof getBoard>>;
export type BoardChange = Board['changes'][number];
export type BoardOpening = Board['openings'][number];

/**
 * Everything for the directory screens, including inactive entries, openings dismissed from
 * Proposals (status 'vacant'), what is on the board for each calling, and who is hidden from
 * Members in need.
 */
export async function getDirectory(ctx: Ctx) {
  const d = await directory(ctx);
  const [openings, onBoard] = await Promise.all([
    ctx.db.query("select o.id, o.calling_id, o.status, c.title from openings o join callings c on c.id = o.calling_id where o.status in ('open', 'vacant') and c.active order by c.title, o.updated_at desc"),
    ctx.db.query("select ch.calling_id, ch.kind, ch.stage, p.name from changes ch join people p on p.id = ch.person_id where ch.status = 'active' order by p.name"),
  ]);
  const vacant = openings.filter((o) => o.status === 'vacant');
  return {
    organizations: d.orgs.map((o) => ({ id: o.id as string, name: o.name as string, sort: o.sort as number })),
    callings: d.callings.map((c) => ({ id: c.id as string, organizationId: c.organization_id as string, organization: c.organization as string, title: c.title as string, multiple: !!c.multiple, active: !!c.active })),
    people: d.people.map((p) => ({ id: p.id as string, name: p.name as string, notes: p.notes as string, active: !!p.active, hiddenFromNeed: !!p.hidden_from_need, hiddenNote: (p.hidden_note ?? '') as string })),
    assignments: d.assignments.map((a) => ({ id: a.id as string, personId: a.person_id as string, callingId: a.calling_id as string, since: a.started_on as string | null })),
    leaders: d.leaders.map((l) => ({ id: l.id as string, name: l.name as string, group: l.grp as 'calling' | 'recording', active: !!l.active })),
    /** Callings in Proposals now (open openings). */
    open: openings.filter((o) => o.status === 'open').map((o) => ({ openingId: o.id as string, callingId: o.calling_id as string, title: o.title as string })),
    /** Callings dismissed from Proposals for now; each can be brought back. */
    vacant: vacant.map((v) => ({ openingId: v.id as string, callingId: v.calling_id as string, title: v.title as string })),
    /** Calls and releases on the board, by calling. */
    onBoard: onBoard.map((b) => ({ callingId: b.calling_id as string, kind: b.kind as 'call' | 'release', stage: b.stage as Stage, name: b.name as string })),
  };
}

export async function getArchive(ctx: Ctx, opts: { q?: string; kind?: 'call' | 'release'; limit?: number } = {}) {
  const params: unknown[] = [];
  let where = "ch.status = 'done'";
  if (opts.q?.trim()) {
    params.push(`%${opts.q.trim().toLowerCase()}%`);
    where += ` and (lower(p.name) like $${params.length} or lower(c.title) like $${params.length})`;
  }
  if (opts.kind) {
    params.push(opts.kind);
    where += ` and ch.kind = $${params.length}`;
  }
  params.push(Math.min(opts.limit ?? 300, 1000));
  const rows = await ctx.db.query(
    `select ch.id, ch.kind, ch.completed_at, ch.announce_on, p.id as person_id, p.name, c.title, o.name as organization
     from changes ch join people p on p.id = ch.person_id join callings c on c.id = ch.calling_id join organizations o on o.id = c.organization_id
     where ${where} order by ch.completed_at desc limit $${params.length}`,
    params,
  );
  return rows.map((r) => ({ id: r.id as string, kind: r.kind as 'call' | 'release', completedAt: r.completed_at as Date, announceOn: r.announce_on as string, personId: r.person_id as string, personName: r.name as string, callingTitle: r.title as string, organization: r.organization as string }));
}

/** One person's record: callings now and before, notes (including declines), and history. */
export async function getPersonRecord(ctx: Ctx, personId: string) {
  const person = await one(ctx, 'select * from people where id = $1', [personId], 'That person');
  const [assignments, notes, events] = await Promise.all([
    ctx.db.query('select a.*, c.title from assignments a join callings c on c.id = a.calling_id where a.person_id = $1 order by a.ended_on nulls first, a.started_on desc', [personId]),
    ctx.db.query('select * from person_notes where person_id = $1 order by created_at desc', [personId]),
    ctx.db.query('select * from events where person_id = $1 order by id desc limit 100', [personId]),
  ]);
  return {
    id: person.id as string,
    name: person.name as string,
    notes: person.notes as string,
    active: !!person.active,
    hiddenFromNeed: !!person.hidden_from_need,
    hiddenNote: (person.hidden_note ?? '') as string,
    callings: assignments.map((a) => ({ assignmentId: a.id as string, callingId: a.calling_id as string, title: a.title as string, since: a.started_on as string | null, ended: a.ended_on as string | null })),
    recordNotes: notes.map((n) => ({ id: n.id as string, kind: n.kind as string, body: n.body as string, by: n.created_by as string, at: n.created_at as Date })),
    history: events.map((e) => ({ id: e.id as number, at: e.at as Date, actor: e.actor as string, summary: e.summary as string })),
  };
}

export async function getHistory(ctx: Ctx, opts: { changeIds?: string[]; personId?: string; callingId?: string; limit?: number }) {
  const params: unknown[] = [];
  const parts: string[] = [];
  if (opts.changeIds?.length) {
    parts.push(`change_id in (${opts.changeIds.map((id) => (params.push(id), `$${params.length}`)).join(', ')})`);
  }
  if (opts.personId) parts.push(`person_id = $${params.push(opts.personId)}`);
  if (opts.callingId) parts.push(`calling_id = $${params.push(opts.callingId)}`);
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await ctx.db.query(`select * from events ${parts.length ? `where ${parts.join(' or ')}` : ''} order by id desc limit $${params.length}`, params);
  return rows.map((e) => ({ id: e.id as number, at: e.at as Date, actor: e.actor as string, summary: e.summary as string }));
}

export type { Stage };
