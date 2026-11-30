// The rules for calling changes. Every screen and every API route goes through
// these functions, so a wrong move is refused in one place with one message.
import { placeholders, type Db } from '@/db/adapter';
import { RuleError, notFound } from './errors';
import { log, one, savePersonNote } from './directory';
import { STAGE_NAMES, STAGE_RANK, isoDay, newId, type ChangeRow, type Ctx, type LeaderGroup, type Stage } from './types';

type Loaded = ChangeRow & { person_name: string; calling_title: string; multiple: boolean };

const CHANGE_SELECT = `select ch.*, p.name as person_name, c.title as calling_title, c.multiple
  from changes ch join people p on p.id = ch.person_id join callings c on c.id = ch.calling_id`;

async function loadChanges(db: Db, ids: string[]): Promise<Loaded[]> {
  if (!ids.length) throw new RuleError('REQUIRED', 'Choose at least one change.');
  const rows = await db.query<Loaded>(`${CHANGE_SELECT} where ch.id in (${placeholders(ids.length)})`, ids);
  if (rows.length !== new Set(ids).size) throw notFound('One of those changes');
  return rows;
}

const label = (c: Loaded) => `${c.person_name}'s ${c.kind === 'call' ? 'call as' : 'release as'} ${c.calling_title}`;

/** A change on hold cannot be changed in any way until it is taken off hold. */
function refuseIfOnHold(c: Loaded) {
  if (c.on_hold) throw new RuleError('ON_HOLD', `${label(c)} is on hold. Take it off hold first.`, 409);
}

async function holders(db: Db, callingId: string) {
  return db.query<{ id: string; person_id: string; name: string }>(
    'select a.id, a.person_id, p.name from assignments a join people p on p.id = a.person_id where a.calling_id = $1 and a.ended_on is null order by p.name',
    [callingId],
  );
}

async function requireLeader(db: Db, id: string | null | undefined, group: LeaderGroup, missing: string): Promise<string> {
  if (!id) throw new RuleError('NEEDS_ASSIGNEE', missing);
  const l = (await db.query<{ id: string; name: string; grp: string; active: boolean }>('select * from leaders where id = $1', [id]))[0];
  if (!l || !l.active) throw notFound('That assignee');
  if (l.grp !== group) {
    throw new RuleError('WRONG_GROUP', group === 'recording' ? `${l.name} is not in the recording group.` : `${l.name} is not in the group that extends calls and sets apart.`);
  }
  return l.id;
}

/**
 * A one-person (distinct) calling being released needs someone, so it goes into Proposals straight
 * away, unless someone is already on the way: it is in Proposals already, or a call to it is on the
 * board. A calling that was dismissed comes back rather than being added twice. A shared calling
 * is not added: releasing one of several teachers does not by itself mean another is needed.
 */
async function ensureOpeningForVacatedCalling(ctx: Ctx, callingId: string) {
  const calling = await one(ctx, 'select * from callings where id = $1', [callingId], 'That calling');
  if (calling.multiple || !calling.active) return;
  const existing = await ctx.db.query("select id from openings where calling_id = $1 and status = 'open'", [callingId]);
  if (existing[0]) return;
  const incoming = await ctx.db.query("select id from changes where calling_id = $1 and kind = 'call' and status = 'active'", [callingId]);
  if (incoming[0]) return;
  const dismissed = (await ctx.db.query<{ id: string }>("select id from openings where calling_id = $1 and status = 'vacant' order by updated_at desc limit 1", [callingId]))[0];
  if (dismissed) {
    await ctx.db.query("update openings set status = 'open', updated_at = $2 where id = $1", [dismissed.id, ctx.now]);
    await log(ctx, 'opening.restore', `Brought ${calling.title} back to Proposals because of a release`, { callingId, openingId: dismissed.id });
    return;
  }
  const id = newId();
  await ctx.db.query("insert into openings (id, calling_id, status, source, created_at, updated_at) values ($1, $2, 'open', 'release', $3, $3)", [id, callingId, ctx.now]);
  await log(ctx, 'opening.open', `Added ${calling.title} to Proposals because of a release`, { callingId, openingId: id });
}

async function createRelease(ctx: Ctx, assignmentId: string, groupId: string, openVacancy: boolean) {
  const a = await one(
    ctx,
    'select a.*, p.name, c.title from assignments a join people p on p.id = a.person_id join callings c on c.id = a.calling_id where a.id = $1 and a.ended_on is null',
    [assignmentId],
    'That current calling',
  );
  const already = await ctx.db.query("select id from changes where assignment_id = $1 and kind = 'release' and status = 'active'", [assignmentId]);
  if (already[0]) return null;
  const id = newId();
  await ctx.db.query(
    `insert into changes (id, kind, person_id, calling_id, assignment_id, group_id, stage, stage_since, created_at, updated_at)
     values ($1, 'release', $2, $3, $4, $5, 'pray', $6, $6, $6)`,
    [id, a.person_id, a.calling_id, assignmentId, groupId, ctx.now],
  );
  await log(ctx, 'release.start', `Started ${a.name}'s release as ${a.title}`, { changeId: id, personId: a.person_id, callingId: a.calling_id });
  if (openVacancy) await ensureOpeningForVacatedCalling(ctx, a.calling_id);
  return id;
}

// ---------- open callings ----------

export async function openCalling(ctx: Ctx, input: { callingId: string; note?: string }) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const calling = await one(t, 'select * from callings where id = $1 and active', [input.callingId], 'That calling');
    const live = await db.query<{ status: string }>("select status from openings where calling_id = $1 and status in ('open', 'in_progress')", [calling.id]);
    if (live.some((o) => o.status === 'open')) throw new RuleError('ALREADY_OPEN', `${calling.title} is already in Open callings.`, 409);
    if (!calling.multiple && live[0]) throw new RuleError('IN_PROGRESS', `Someone is already being called as ${calling.title}.`, 409);
    const id = newId();
    await db.query("insert into openings (id, calling_id, status, note, created_at, updated_at) values ($1, $2, 'open', $3, $4, $4)", [id, calling.id, input.note ?? '', ctx.now]);
    await log(t, 'opening.open', `Added ${calling.title} to Open callings`, { callingId: calling.id, openingId: id });
    return { id };
  });
}

export async function leaveVacant(ctx: Ctx, openingId: string) {
  const o = await one(ctx, 'select o.*, c.title from openings o join callings c on c.id = o.calling_id where o.id = $1', [openingId], 'That open calling');
  if (o.status !== 'open') throw new RuleError('NOT_OPEN', `${o.title} is not in Open callings.`);
  await ctx.db.query("update openings set status = 'vacant', updated_at = $2 where id = $1", [openingId, ctx.now]);
  await log(ctx, 'opening.vacant', `Left ${o.title} vacant for now`, { callingId: o.calling_id, openingId });
}

export async function restoreOpening(ctx: Ctx, openingId: string) {
  const o = await one(ctx, 'select o.*, c.title from openings o join callings c on c.id = o.calling_id where o.id = $1', [openingId], 'That calling');
  if (o.status !== 'vacant') throw new RuleError('NOT_VACANT', `${o.title} was not left vacant.`);
  await ctx.db.query("update openings set status = 'open', updated_at = $2 where id = $1", [openingId, ctx.now]);
  await log(ctx, 'opening.restore', `Brought ${o.title} back to Open callings`, { callingId: o.calling_id, openingId });
}

// ---------- proposals ----------

export async function propose(ctx: Ctx, input: { personId: string; callingId: string; releaseAssignmentIds?: string[] }) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const person = await one(t, 'select * from people where id = $1 and active', [input.personId], 'That person');
    const calling = await one(t, 'select * from callings where id = $1 and active', [input.callingId], 'That calling');
    const current = await holders(db, calling.id);
    if (current.some((h) => h.person_id === person.id)) throw new RuleError('ALREADY_SERVING', `${person.name} is already serving as ${calling.title}.`, 409);
    const inFlight = await db.query("select id from changes where person_id = $1 and calling_id = $2 and kind = 'call' and status = 'active'", [person.id, calling.id]);
    if (inFlight[0]) throw new RuleError('IN_PROGRESS', `${person.name} is already being called as ${calling.title}.`, 409);

    // Releases chosen now start when this person is selected: their own current callings, and,
    // for a shared calling, anyone else serving in it (a suggestion only; that release is its own card).
    const releaseIds = [...new Set(input.releaseAssignmentIds ?? [])];
    if (releaseIds.length) {
      const ok = await db.query<{ id: string }>(
        `select id from assignments where ended_on is null and (person_id = $1 or (calling_id = $2 and $3)) and id in (${placeholders(releaseIds.length, 3)})`,
        [person.id, calling.id, !!calling.multiple, ...releaseIds],
      );
      if (ok.length !== releaseIds.length) {
        throw new RuleError(
          'BAD_RELEASE',
          calling.multiple
            ? `One of the callings to release is not a current calling of ${person.name}, and that person does not serve as ${calling.title}.`
            : `One of the callings to release is not a current calling of ${person.name}.`,
        );
      }
    }

    let opening = (await db.query<{ id: string }>("select id from openings where calling_id = $1 and status = 'open' order by created_at limit 1", [calling.id]))[0];
    if (!opening) {
      // Proposing for a calling that is filled, shared, or was left vacant puts it under consideration.
      const busy = !calling.multiple && (await db.query("select id from openings where calling_id = $1 and status = 'in_progress'", [calling.id]))[0];
      if (busy) throw new RuleError('IN_PROGRESS', `Someone is already being called as ${calling.title}.`, 409);
      opening = { id: newId() };
      await db.query("insert into openings (id, calling_id, status, created_at, updated_at) values ($1, $2, 'open', $3, $3)", [opening.id, calling.id, ctx.now]);
    }

    const prior = (await db.query<{ id: string; status: string }>('select id, status from proposals where opening_id = $1 and person_id = $2', [opening.id, person.id]))[0];
    if (prior?.status === 'declined') throw new RuleError('DECLINED_BEFORE', `${person.name} declined ${calling.title}, so cannot be proposed for it again.`, 409);
    if (prior?.status === 'proposed' || prior?.status === 'selected') throw new RuleError('DUPLICATE', `${person.name} is already proposed for ${calling.title}.`, 409);
    const id = prior?.id ?? newId();
    if (prior) {
      await db.query("update proposals set status = 'proposed', release_assignment_ids = $2, updated_at = $3 where id = $1", [id, JSON.stringify(releaseIds), ctx.now]);
    } else {
      await db.query("insert into proposals (id, opening_id, person_id, status, release_assignment_ids, created_at, updated_at) values ($1, $2, $3, 'proposed', $4, $5, $5)", [
        id,
        opening.id,
        person.id,
        JSON.stringify(releaseIds),
        ctx.now,
      ]);
    }
    await log(t, 'proposal.add', `Proposed ${person.name} for ${calling.title}`, { personId: person.id, callingId: calling.id, openingId: opening.id });
    return { id, openingId: opening.id };
  });
}

export async function withdrawProposal(ctx: Ctx, proposalId: string) {
  const p = await one(
    ctx,
    'select pr.*, pe.name, c.title, o.calling_id from proposals pr join people pe on pe.id = pr.person_id join openings o on o.id = pr.opening_id join callings c on c.id = o.calling_id where pr.id = $1',
    [proposalId],
    'That proposal',
  );
  if (p.status !== 'proposed') throw new RuleError('NOT_PROPOSED', `${p.name} is no longer just a candidate for ${p.title}.`);
  await ctx.db.query("update proposals set status = 'withdrawn', updated_at = $2 where id = $1", [proposalId, ctx.now]);
  await log(ctx, 'proposal.withdraw', `Removed ${p.name} as a candidate for ${p.title}`, { personId: p.person_id, callingId: p.calling_id, openingId: p.opening_id });
}

/** Chooses one candidate. This is the step that puts work on the board. */
export async function selectProposal(ctx: Ctx, proposalId: string) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const p = await one(
      t,
      `select pr.*, pe.name, c.title, c.multiple, o.calling_id, o.status as opening_status
       from proposals pr join people pe on pe.id = pr.person_id join openings o on o.id = pr.opening_id join callings c on c.id = o.calling_id where pr.id = $1`,
      [proposalId],
      'That proposal',
    );
    if (p.status !== 'proposed') throw new RuleError('NOT_PROPOSED', `${p.name} is not an open candidate for ${p.title}.`);
    if (p.opening_status !== 'open') throw new RuleError('NOT_OPEN', `${p.title} is not in Open callings.`);
    if (!p.multiple) {
      const other = await db.query<{ name: string }>(
        "select pe.name from changes ch join people pe on pe.id = ch.person_id where ch.calling_id = $1 and ch.kind = 'call' and ch.status = 'active'",
        [p.calling_id],
      );
      if (other[0]) throw new RuleError('SEAT_TAKEN', `${other[0].name} is already being called as ${p.title}. Only one person serves in it.`, 409);
    }
    const groupId = newId();
    const callId = newId();
    await db.query(
      `insert into changes (id, kind, person_id, calling_id, opening_id, proposal_id, group_id, stage, stage_since, created_at, updated_at)
       values ($1, 'call', $2, $3, $4, $5, $6, 'pray', $7, $7, $7)`,
      [callId, p.person_id, p.calling_id, p.opening_id, proposalId, groupId, ctx.now],
    );
    const created = [callId];
    for (const assignmentId of JSON.parse(p.release_assignment_ids || '[]') as string[]) {
      const still = (await db.query<{ person_id: string }>('select person_id from assignments where id = $1 and ended_on is null', [assignmentId]))[0];
      if (!still) continue;
      // The candidate's own releases go with the call. Another holder of a shared calling is
      // released on their own: a separate card, not tied to this call.
      const id = await createRelease(t, assignmentId, still.person_id === p.person_id ? groupId : newId(), true);
      if (id) created.push(id);
    }
    if (!p.multiple) {
      // Whoever holds a one-person calling now is released by this call.
      for (const h of await holders(db, p.calling_id)) {
        if (h.person_id === p.person_id) continue;
        const id = await createRelease(t, h.id, groupId, false);
        if (id) created.push(id);
      }
    }
    await db.query("update proposals set status = 'selected', updated_at = $2 where id = $1", [proposalId, ctx.now]);
    await db.query("update openings set status = 'in_progress', updated_at = $2 where id = $1", [p.opening_id, ctx.now]);
    await log(t, 'proposal.select', `Selected ${p.name} for ${p.title}`, { changeId: callId, personId: p.person_id, callingId: p.calling_id, openingId: p.opening_id });
    return { changeIds: created, groupId };
  });
}

/** A release with no new calling attached. */
export async function releaseOnly(ctx: Ctx, input: { personId: string; assignmentIds: string[] }) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const person = await one(t, 'select * from people where id = $1', [input.personId], 'That person');
    const ids = [...new Set(input.assignmentIds)];
    if (!ids.length) throw new RuleError('REQUIRED', 'Choose at least one calling to release.');
    const own = await db.query<{ id: string }>(`select id from assignments where person_id = $1 and ended_on is null and id in (${placeholders(ids.length, 1)})`, [person.id, ...ids]);
    if (own.length !== ids.length) throw new RuleError('BAD_RELEASE', `One of those is not a current calling of ${person.name}.`);
    const groupId = newId();
    const created: string[] = [];
    for (const id of ids) {
      const made = await createRelease(t, id, groupId, true);
      if (!made) throw new RuleError('IN_PROGRESS', `One of those releases is already on the board for ${person.name}.`, 409);
      created.push(made);
    }
    return { changeIds: created, groupId };
  });
}

// ---------- moving ----------

/** Where a change may go next. Releases are never set apart. */
function forwardTargets(c: Loaded): Stage[] {
  switch (c.stage) {
    case 'pray':
      return ['schedule'];
    case 'schedule':
      return ['ready'];
    case 'ready':
      return ['record'];
    case 'record':
      return c.kind === 'call' ? ['set_apart'] : ['complete'];
    case 'set_apart':
      return ['complete'];
    default:
      return [];
  }
}

export function nextStage(c: Pick<ChangeRow, 'stage' | 'kind' | 'response'>): Stage | null {
  if (c.stage === 'schedule') return c.kind === 'release' || c.response === 'accepted' ? 'ready' : null;
  return forwardTargets(c as Loaded)[0] ?? null;
}

export interface MoveInput {
  changeIds: string[];
  stage: Stage;
  leaderId?: string | null;
  appointmentAt?: string;
  announceOn?: string;
}

async function applyCompletion(ctx: Ctx, c: Loaded) {
  const day = isoDay(ctx.now);
  if (c.kind === 'release') {
    await ctx.db.query('update assignments set ended_on = $2 where id = $1', [c.assignment_id, day]);
    return c.assignment_id;
  }
  const id = newId();
  await ctx.db.query('insert into assignments (id, person_id, calling_id, started_on) values ($1, $2, $3, $4)', [id, c.person_id, c.calling_id, c.announce_on || day]);
  if (c.opening_id) await ctx.db.query("update openings set status = 'filled', updated_at = $2 where id = $1", [c.opening_id, ctx.now]);
  return id;
}

async function undoCompletion(ctx: Ctx, c: Loaded) {
  if (c.kind === 'release') {
    await ctx.db.query('update assignments set ended_on = null where id = $1', [c.assignment_id]);
    return c.assignment_id;
  }
  if (c.assignment_id) {
    await ctx.db.query('update changes set assignment_id = null where id = $1', [c.id]);
    await ctx.db.query('delete from assignments where id = $1', [c.assignment_id]);
  }
  if (c.opening_id) await ctx.db.query("update openings set status = 'in_progress', updated_at = $2 where id = $1", [c.opening_id, ctx.now]);
  return null;
}

async function moveOne(ctx: Ctx, c: Loaded, input: MoveInput, warnings: string[]) {
  const { db } = ctx;
  const target = input.stage;
  if (c.status !== 'active' && c.status !== 'done') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
  refuseIfOnHold(c);
  const from = c.stage;
  const set: Record<string, unknown> = {};
  const forward = STAGE_RANK[target] > STAGE_RANK[from];
  const backward = STAGE_RANK[target] < STAGE_RANK[from];

  if (forward) {
    if (!forwardTargets(c).includes(target)) {
      if (target === 'set_apart' && c.kind === 'release') throw new RuleError('RELEASE_NO_SET_APART', `${label(c)} is a release, and releases are not set apart. Move it to Complete once it is recorded.`);
      if (target === 'complete' && c.kind === 'call' && from === 'record') throw new RuleError('NEEDS_SET_APART', `${label(c)} has to be set apart before it is complete.`);
      const next = forwardTargets(c)[0];
      throw new RuleError('ONE_STEP', `${label(c)} is in ${STAGE_NAMES[from]}. The next step is ${next ? STAGE_NAMES[next] : 'none'}, not ${STAGE_NAMES[target]}.`);
    }
  }
  if (target === 'schedule' && (forward || input.leaderId !== undefined)) {
    set.schedule_leader_id = await requireLeader(db, input.leaderId ?? c.schedule_leader_id, 'calling', `Choose who will meet with ${c.person_name} before moving to Schedule appointment.`);
  }
  if (target === 'ready' && !backward && c.kind === 'call') {
    if (!c.response) throw new RuleError('NEEDS_RESPONSE', `Record how the visit with ${c.person_name} went before moving ${label(c)}.`);
    if (c.response === 'thinking') throw new RuleError('THINKING', `${c.person_name} is still thinking about ${c.calling_title}. Record the answer first.`);
  }
  if (target === 'record' && (forward || input.leaderId !== undefined)) {
    set.record_leader_id = await requireLeader(db, input.leaderId ?? c.record_leader_id, 'recording', `Choose who will record ${label(c)} before moving to Ready to record.`);
    if (forward) set.announce_on = input.announceOn || c.announce_on || isoDay(ctx.now);
  }
  if (target === 'set_apart' && (forward || input.leaderId !== undefined)) {
    set.set_apart_leader_id = await requireLeader(db, input.leaderId ?? c.set_apart_leader_id, 'calling', `Choose who will set ${c.person_name} apart before moving to Ready to set apart.`);
  }
  if (input.appointmentAt !== undefined && target === 'schedule') set.appointment_at = input.appointmentAt;
  if (input.announceOn !== undefined && target === 'ready') set.announce_on = input.announceOn;

  if (target === 'complete' && from !== 'complete') {
    set.assignment_id = await applyCompletion(ctx, c);
    set.status = 'done';
    set.completed_at = ctx.now;
  }
  if (from === 'complete' && target !== 'complete') {
    set.assignment_id = await undoCompletion(ctx, c);
    set.status = 'active';
    set.completed_at = null;
  }
  if (backward && STAGE_RANK[target] <= STAGE_RANK.schedule) set.response = null;

  // A replacement moving ahead of the person they replace is allowed, but flagged.
  if (c.kind === 'call' && !c.multiple && (target === 'ready' || target === 'record') && !backward) {
    const behind = await db.query<{ name: string; stage: Stage }>(
      `select p.name, ch.stage from assignments a join people p on p.id = a.person_id
       left join changes ch on ch.assignment_id = a.id and ch.kind = 'release' and ch.status = 'active'
       where a.calling_id = $1 and a.ended_on is null and a.person_id <> $2`,
      [c.calling_id, c.person_id],
    );
    for (const h of behind) {
      if (!h.stage) warnings.push(`${h.name} is still serving as ${c.calling_title} and has no release on the board.`);
      else if (STAGE_RANK[h.stage] < STAGE_RANK[target]) warnings.push(`${h.name}'s release as ${c.calling_title} is still in ${STAGE_NAMES[h.stage]}.`);
    }
  }

  if (from !== target) {
    set.stage = target;
    set.stage_since = ctx.now;
  }
  // Sending what is already there (the same assignee again, say) is not a change.
  for (const k of Object.keys(set)) if (set[k] === (c as unknown as Record<string, unknown>)[k]) delete set[k];
  if (!Object.keys(set).length) return;
  set.updated_at = ctx.now;
  const cols = Object.keys(set);
  await db.query(`update changes set ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [c.id, ...cols.map((k) => set[k])]);
  const refs = { changeId: c.id, personId: c.person_id, callingId: c.calling_id };
  if (from !== target) await log(ctx, 'change.move', `Moved ${label(c)} from ${STAGE_NAMES[from]} to ${STAGE_NAMES[target]}`, refs);
  // A move within the same stage can still change the assignee or the appointment.
  else await log(ctx, 'change.update', `Updated details on ${label(c)}`, refs);
}

/** Moves changes to a stage. Moving only some of a person's changes is what splits a card. */
export async function moveChanges(ctx: Ctx, input: MoveInput): Promise<{ warnings: string[] }> {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const warnings: string[] = [];
    for (const c of await loadChanges(db, input.changeIds)) await moveOne(t, c, input, warnings);
    return { warnings: [...new Set(warnings)] };
  });
}

/** Moves each change to its own natural next stage. */
export async function advance(ctx: Ctx, input: Omit<MoveInput, 'stage'>): Promise<{ warnings: string[] }> {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const warnings: string[] = [];
    for (const c of await loadChanges(db, input.changeIds)) {
      refuseIfOnHold(c);
      const stage = nextStage(c);
      if (!stage) {
        if (c.stage === 'schedule') throw new RuleError('NEEDS_RESPONSE', `Record how the visit with ${c.person_name} went before moving ${label(c)}.`);
        throw new RuleError('NO_NEXT', `${label(c)} has no next step.`);
      }
      await moveOne(t, c, { ...input, stage }, warnings);
    }
    return { warnings: [...new Set(warnings)] };
  });
}

// ---------- the response after the visit ----------

export interface ResponseInput {
  changeIds: string[];
  /** accepted → Ready to announce; hold (accepted, but hold) → Ready to announce, on hold; thinking → stays in Schedule appointment, on hold. */
  outcome: 'accepted' | 'hold' | 'thinking' | 'declined';
  /** Why it is on hold. Required for hold and thinking. */
  note?: string;
  announceOn?: string;
  /** Required for declined. Saved on the person's record. */
  reason?: string;
  /** Releases tied to a declined call that should be cancelled with it. */
  cancelChangeIds?: string[];
}

async function removeUnusedAutoOpening(ctx: Ctx, callingId: string) {
  await ctx.db.query(
    "delete from openings o where o.calling_id = $1 and o.status = 'open' and o.source = 'release' and not exists (select 1 from proposals p where p.opening_id = o.id)",
    [callingId],
  );
}

async function cancelRelease(ctx: Ctx, c: Loaded, why: string) {
  await ctx.db.query("update changes set status = 'cancelled', updated_at = $2 where id = $1", [c.id, ctx.now]);
  await removeUnusedAutoOpening(ctx, c.calling_id);
  await log(ctx, 'release.cancel', `Cancelled ${label(c)}${why}`, { changeId: c.id, personId: c.person_id, callingId: c.calling_id });
}

const holdEvent = (ctx: Ctx, c: Loaded, note: string) => log(ctx, 'change.hold', `Put ${label(c)} on hold: ${note}`, { changeId: c.id, personId: c.person_id, callingId: c.calling_id });

export async function recordResponse(ctx: Ctx, input: ResponseInput): Promise<{ warnings: string[] }> {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const changes = await loadChanges(db, input.changeIds);
    const warnings: string[] = [];
    for (const c of changes) {
      if (c.status !== 'active') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
      refuseIfOnHold(c);
      if (!['schedule', 'ready'].includes(c.stage)) throw new RuleError('TOO_EARLY', `${label(c)} is in ${STAGE_NAMES[c.stage]}. A response is recorded after the appointment.`);
    }
    const calls = changes.filter((c) => c.kind === 'call');

    if (input.outcome === 'declined') {
      const reason = String(input.reason ?? '').trim();
      if (!calls.length) throw new RuleError('NO_CALL', 'Only a call can be declined.');
      if (!reason) throw new RuleError('REQUIRED', 'Say why the call was declined. It is kept on their record.');
      for (const c of calls) {
        await db.query("update changes set status = 'declined', updated_at = $2 where id = $1", [c.id, ctx.now]);
        if (c.proposal_id) await db.query("update proposals set status = 'declined', decline_reason = $2, updated_at = $3 where id = $1", [c.proposal_id, reason, ctx.now]);
        if (c.opening_id) await db.query("update openings set status = 'open', updated_at = $2 where id = $1", [c.opening_id, ctx.now]);
        // The decline's own event, next, is the history for this note.
        await savePersonNote(t, { personId: c.person_id, callingId: c.calling_id, kind: 'declined', body: `Declined ${c.calling_title}: ${reason}` });
        await log(t, 'call.decline', `${c.person_name} declined ${c.calling_title}`, { changeId: c.id, personId: c.person_id, callingId: c.calling_id, openingId: c.opening_id });
        const left = await db.query<{ name: string }>(
          "select p.name from changes ch join people p on p.id = ch.person_id where ch.group_id = $1 and ch.kind = 'release' and ch.status = 'active' and ch.person_id <> $2",
          [c.group_id, c.person_id],
        );
        for (const l of left) warnings.push(`${l.name}'s release as ${c.calling_title} is still on the board.`);
      }
      const cancelIds = [...new Set(input.cancelChangeIds ?? [])];
      if (cancelIds.length) {
        const groups = new Set(calls.map((c) => c.group_id));
        for (const r of await loadChanges(db, cancelIds)) {
          if (r.kind !== 'release' || r.status !== 'active' || !groups.has(r.group_id)) throw new RuleError('BAD_CANCEL', `${label(r)} is not a release tied to this call.`);
          refuseIfOnHold(r);
          await cancelRelease(t, r, ' along with the declined call');
        }
      }
      return { warnings };
    }

    if (input.outcome === 'thinking' && !calls.length) throw new RuleError('NO_CALL', 'Only a call can be waiting on an answer.');
    const onHold = input.outcome !== 'accepted';
    const holdNote = onHold ? String(input.note ?? '').trim() : '';
    if (onHold && !holdNote) throw new RuleError('REQUIRED', 'Say why this is on hold. The note is shown on the card.');
    const stage: Stage = input.outcome === 'thinking' ? 'schedule' : 'ready';
    for (const c of changes) {
      const response = c.kind === 'call' ? (input.outcome === 'thinking' ? 'thinking' : 'accepted') : null;
      const announceOn = input.announceOn ?? c.announce_on;
      // A release already in that stage with nothing new to save is left alone.
      if (c.kind === 'release' && !onHold && c.stage === stage && announceOn === c.announce_on) continue;
      await db.query('update changes set response = $2, on_hold = $3, hold_note = $4, announce_on = $5, stage = $6, stage_since = $7, updated_at = $8 where id = $1', [
        c.id,
        response,
        onHold,
        holdNote,
        announceOn,
        stage,
        c.stage === stage ? c.stage_since : ctx.now,
        ctx.now,
      ]);
      const refs = { changeId: c.id, personId: c.person_id, callingId: c.calling_id };
      const what = input.outcome === 'accepted' ? 'accepted' : input.outcome === 'thinking' ? 'still thinking' : 'accepted, but hold';
      if (c.kind === 'call') await log(t, 'call.response', `${c.person_name} on ${c.calling_title}: ${what}`, refs);
      else if (c.stage !== stage) await log(t, 'change.move', `Moved ${label(c)} from ${STAGE_NAMES[c.stage]} to ${STAGE_NAMES[stage]}`, refs);
      else if (!onHold) await log(t, 'change.update', `Updated details on ${label(c)}`, refs);
      if (onHold) await holdEvent(t, c, holdNote);
    }
    return { warnings };
  });
}

// ---------- on hold ----------

export interface HoldInput {
  changeIds: string[];
  /** Required: why it goes on hold, or what changed when it comes off. */
  note: string;
}

/** Puts changes on hold. They keep their stage, and nothing about them can change until they are taken off hold. */
export async function putOnHold(ctx: Ctx, input: HoldInput) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const note = String(input.note ?? '').trim();
    if (!note) throw new RuleError('REQUIRED', 'Say why this is on hold. The note is shown on the card.');
    const changes = await loadChanges(db, input.changeIds);
    for (const c of changes) {
      if (c.status === 'done' || c.stage === 'complete') throw new RuleError('COMPLETE', `${label(c)} is complete, so it cannot be put on hold.`);
      if (c.status !== 'active') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
      if (c.on_hold) throw new RuleError('ON_HOLD', `${label(c)} is already on hold.`, 409);
    }
    for (const c of changes) {
      await db.query('update changes set on_hold = true, hold_note = $2, updated_at = $3 where id = $1', [c.id, note, ctx.now]);
      await holdEvent(t, c, note);
    }
  });
}

/** Takes changes off hold. They stay in their stage and can be moved and changed again. */
export async function takeOffHold(ctx: Ctx, input: HoldInput) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const note = String(input.note ?? '').trim();
    if (!note) throw new RuleError('REQUIRED', 'Say what changed. The note is kept in the history.');
    const changes = await loadChanges(db, input.changeIds);
    for (const c of changes) {
      if (c.status !== 'active') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
      if (!c.on_hold) throw new RuleError('NOT_ON_HOLD', `${label(c)} is not on hold.`, 409);
    }
    for (const c of changes) {
      await db.query("update changes set on_hold = false, hold_note = '', updated_at = $2 where id = $1", [c.id, ctx.now]);
      await log(t, 'change.unhold', `Took ${label(c)} off hold: ${note}`, { changeId: c.id, personId: c.person_id, callingId: c.calling_id });
    }
  });
}

// ---------- details and cancelling ----------

export async function updateChange(
  ctx: Ctx,
  id: string,
  input: { scheduleLeaderId?: string | null; recordLeaderId?: string | null; setApartLeaderId?: string | null; appointmentAt?: string; announceOn?: string; note?: string },
) {
  const c = (await loadChanges(ctx.db, [id]))[0];
  if (c.status !== 'active') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
  refuseIfOnHold(c);
  const set: Record<string, unknown> = {};
  if (input.scheduleLeaderId !== undefined) set.schedule_leader_id = input.scheduleLeaderId ? await requireLeader(ctx.db, input.scheduleLeaderId, 'calling', '') : null;
  if (input.recordLeaderId !== undefined) set.record_leader_id = input.recordLeaderId ? await requireLeader(ctx.db, input.recordLeaderId, 'recording', '') : null;
  if (input.setApartLeaderId !== undefined) set.set_apart_leader_id = input.setApartLeaderId ? await requireLeader(ctx.db, input.setApartLeaderId, 'calling', '') : null;
  if (input.appointmentAt !== undefined) set.appointment_at = input.appointmentAt;
  if (input.announceOn !== undefined) set.announce_on = input.announceOn;
  if (input.note !== undefined) set.note = input.note;
  if (!Object.keys(set).length) return;
  set.updated_at = ctx.now;
  const cols = Object.keys(set);
  await ctx.db.query(`update changes set ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [id, ...cols.map((k) => set[k])]);
  await log(ctx, 'change.update', `Updated details on ${label(c)}`, { changeId: id, personId: c.person_id, callingId: c.calling_id });
}

/** Takes a change off the board without completing it. A cancelled call puts its candidate and calling back. */
export async function cancelChange(ctx: Ctx, id: string) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const c = (await loadChanges(db, [id]))[0];
    if (c.status !== 'active') throw new RuleError('NOT_ACTIVE', `${label(c)} is no longer on the board.`);
    refuseIfOnHold(c);
    if (c.kind === 'release') return cancelRelease(t, c, '');
    await db.query("update changes set status = 'cancelled', updated_at = $2 where id = $1", [id, ctx.now]);
    if (c.proposal_id) await db.query("update proposals set status = 'proposed', updated_at = $2 where id = $1", [c.proposal_id, ctx.now]);
    if (c.opening_id) await db.query("update openings set status = 'open', updated_at = $2 where id = $1", [c.opening_id, ctx.now]);
    await log(t, 'call.cancel', `Cancelled ${label(c)}`, { changeId: id, personId: c.person_id, callingId: c.calling_id, openingId: c.opening_id });
  });
}
