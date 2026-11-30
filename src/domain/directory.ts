// The ward's directory: organizations, callings, people, who serves where,
// and the leaders who can be made responsible for a step. Entered by hand or
// loaded from a JSON file; nothing here talks to any outside system.
import { RuleError, notFound } from './errors';
import { isoDay, newId, type Ctx, type LeaderGroup } from './types';

export interface Refs {
  changeId?: string | null;
  personId?: string | null;
  callingId?: string | null;
  openingId?: string | null;
}

export async function log(ctx: Ctx, action: string, summary: string, refs: Refs = {}) {
  await ctx.db.query(
    'insert into events (at, actor, action, summary, change_id, person_id, calling_id, opening_id) values ($1, $2, $3, $4, $5, $6, $7, $8)',
    [ctx.now, ctx.actor, action, summary, refs.changeId ?? null, refs.personId ?? null, refs.callingId ?? null, refs.openingId ?? null],
  );
}

const clean = (s: unknown, what: string) => {
  const v = String(s ?? '').trim();
  if (!v) throw new RuleError('REQUIRED', `${what} is required.`);
  return v;
};

export async function one<T = any>(ctx: Ctx, sql: string, params: unknown[], what: string): Promise<T> {
  const rows = await ctx.db.query<T>(sql, params);
  if (!rows[0]) throw notFound(what);
  return rows[0];
}

export async function addOrganization(ctx: Ctx, input: { id?: string; name: string; sort?: number }) {
  const name = clean(input.name, 'The organization name');
  const dup = await ctx.db.query('select id from organizations where lower(name) = lower($1)', [name]);
  if (dup[0]) throw new RuleError('DUPLICATE', `There is already an organization called ${name}.`, 409);
  const id = input.id ?? newId();
  await ctx.db.query('insert into organizations (id, name, sort) values ($1, $2, $3)', [id, name, input.sort ?? 0]);
  await log(ctx, 'organization.add', `Added organization ${name}`);
  return { id, name };
}

export async function addCalling(ctx: Ctx, input: { id?: string; organizationId: string; title: string; multiple?: boolean }) {
  const title = clean(input.title, 'The calling title');
  await one(ctx, 'select id from organizations where id = $1', [input.organizationId], 'That organization');
  const id = input.id ?? newId();
  await ctx.db.query('insert into callings (id, organization_id, title, multiple) values ($1, $2, $3, $4)', [id, input.organizationId, title, !!input.multiple]);
  await log(ctx, 'calling.add', `Added calling ${title}`, { callingId: id });
  return { id, title };
}

export async function updateCalling(ctx: Ctx, id: string, input: { title?: string; multiple?: boolean; active?: boolean; organizationId?: string }) {
  const c = await one(ctx, 'select * from callings where id = $1', [id], 'That calling');
  if (input.multiple === false && c.multiple) {
    const holders = await ctx.db.query('select id from assignments where calling_id = $1 and ended_on is null', [id]);
    if (holders.length > 1) throw new RuleError('HAS_HOLDERS', `${c.title} has ${holders.length} people serving, so it cannot become a one-person calling.`);
  }
  await ctx.db.query('update callings set title = $2, multiple = $3, active = $4, organization_id = $5 where id = $1', [
    id,
    input.title !== undefined ? clean(input.title, 'The calling title') : c.title,
    input.multiple ?? c.multiple,
    input.active ?? c.active,
    input.organizationId ?? c.organization_id,
  ]);
  await log(ctx, 'calling.update', `Updated calling ${input.title ?? c.title}`, { callingId: id });
}

export async function addPerson(ctx: Ctx, input: { id?: string; name: string; notes?: string }) {
  const name = clean(input.name, 'The name');
  const id = input.id ?? newId();
  await ctx.db.query('insert into people (id, name, notes, created_at) values ($1, $2, $3, $4)', [id, name, input.notes ?? '', ctx.now]);
  await log(ctx, 'person.add', `Added ${name}`, { personId: id });
  return { id, name };
}

export async function updatePerson(ctx: Ctx, id: string, input: { name?: string; notes?: string; active?: boolean }) {
  const p = await one(ctx, 'select * from people where id = $1', [id], 'That person');
  if (input.active === false) {
    const busy = await ctx.db.query("select id from changes where person_id = $1 and status = 'active'", [id]);
    if (busy[0]) throw new RuleError('IN_PROGRESS', `${p.name} has changes on the board. Finish or cancel those first.`);
  }
  await ctx.db.query('update people set name = $2, notes = $3, active = $4 where id = $1', [
    id,
    input.name !== undefined ? clean(input.name, 'The name') : p.name,
    input.notes ?? p.notes,
    input.active ?? p.active,
  ]);
  await log(ctx, 'person.update', `Updated ${input.name ?? p.name}`, { personId: id });
}

/** Saves a note without writing history. Only for a rule that writes its own event for the same act (a declined call). */
export async function savePersonNote(ctx: Ctx, input: { personId: string; body: string; kind?: 'note' | 'declined'; callingId?: string | null }) {
  const body = clean(input.body, 'The note');
  const person = await one<{ id: string; name: string }>(ctx, 'select id, name from people where id = $1', [input.personId], 'That person');
  await ctx.db.query('insert into person_notes (id, person_id, calling_id, kind, body, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7)', [
    newId(),
    person.id,
    input.callingId ?? null,
    input.kind ?? 'note',
    body,
    ctx.actor,
    ctx.now,
  ]);
  return person;
}

/** A note on a person's record. History says that a note was added, never what it says. */
export async function addPersonNote(ctx: Ctx, input: { personId: string; body: string; callingId?: string | null }) {
  const person = await savePersonNote(ctx, { ...input, kind: 'note' });
  await log(ctx, 'person.note', `Added a note to ${person.name}'s record`, { personId: person.id, callingId: input.callingId ?? null });
}

export async function addLeader(ctx: Ctx, input: { id?: string; name: string; group: LeaderGroup }) {
  const name = clean(input.name, 'The name');
  if (input.group !== 'calling' && input.group !== 'recording') throw new RuleError('BAD_GROUP', 'The group must be "calling" or "recording".');
  const id = input.id ?? newId();
  await ctx.db.query('insert into leaders (id, name, grp) values ($1, $2, $3)', [id, name, input.group]);
  await log(ctx, 'leader.add', `Added ${name} to the ${input.group} group`);
  return { id, name };
}

export async function updateLeader(ctx: Ctx, id: string, input: { name?: string; group?: LeaderGroup; active?: boolean }) {
  const l = await one<{ name: string; grp: LeaderGroup; active: boolean }>(ctx, 'select * from leaders where id = $1', [id], 'That assignee');
  const name = input.name !== undefined ? clean(input.name, 'The name') : l.name;
  const group = input.group ?? l.grp;
  const active = input.active ?? l.active;
  if (group !== 'calling' && group !== 'recording') throw new RuleError('BAD_GROUP', 'The group must be "calling" or "recording".');
  const parts: string[] = [];
  if (name !== l.name) parts.push(`renamed assignee ${l.name} to ${name}`);
  if (group !== l.grp) parts.push(parts.length ? `moved to the ${group} group` : `moved assignee ${name} to the ${group} group`);
  if (active !== l.active) parts.push(parts.length ? (active ? 'reactivated' : 'deactivated') : `${active ? 'reactivated' : 'deactivated'} assignee ${name}`);
  if (!parts.length) return;
  await ctx.db.query('update leaders set name = $2, grp = $3, active = $4 where id = $1', [id, name, group, active]);
  const summary = parts.join('; ');
  await log(ctx, 'leader.update', summary[0].toUpperCase() + summary.slice(1));
}

/** Records that someone already serves in a calling. For bringing the tracker in line with reality, not for new calls. */
export async function setAssignment(ctx: Ctx, input: { id?: string; personId: string; callingId: string; startedOn?: string }) {
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const person = await one(t, 'select * from people where id = $1', [input.personId], 'That person');
    const calling = await one(t, 'select * from callings where id = $1', [input.callingId], 'That calling');
    const holders = await db.query<{ person_id: string; name: string }>(
      'select a.person_id, p.name from assignments a join people p on p.id = a.person_id where a.calling_id = $1 and a.ended_on is null',
      [calling.id],
    );
    if (holders.some((x) => x.person_id === person.id)) throw new RuleError('ALREADY_SERVING', `${person.name} is already serving as ${calling.title}.`, 409);
    if (!calling.multiple && holders[0]) throw new RuleError('SEAT_TAKEN', `${holders[0].name} is serving as ${calling.title}. End that first, or mark the calling as shared.`);
    const id = input.id ?? newId();
    await db.query('insert into assignments (id, person_id, calling_id, started_on) values ($1, $2, $3, $4)', [id, person.id, calling.id, input.startedOn ?? null]);
    await log(t, 'assignment.set', `Recorded ${person.name} as ${calling.title}`, { personId: person.id, callingId: calling.id });
    return { id };
  });
}

export async function endAssignment(ctx: Ctx, id: string, endedOn?: string) {
  const a = await one(
    ctx,
    'select a.*, p.name, c.title from assignments a join people p on p.id = a.person_id join callings c on c.id = a.calling_id where a.id = $1',
    [id],
    'That calling record',
  );
  if (a.ended_on) throw new RuleError('ALREADY_ENDED', `${a.name} is no longer recorded as ${a.title}.`, 409);
  const busy = await ctx.db.query("select id from changes where assignment_id = $1 and status = 'active'", [id]);
  if (busy[0]) throw new RuleError('IN_PROGRESS', `${a.name}'s release from ${a.title} is on the board. Move that card instead.`);
  await ctx.db.query('update assignments set ended_on = $2 where id = $1', [id, endedOn ?? isoDay(ctx.now)]);
  await log(ctx, 'assignment.end', `Recorded that ${a.name} no longer serves as ${a.title}`, { personId: a.person_id, callingId: a.calling_id });
}
