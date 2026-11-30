// Loading and saving a ward as one JSON file (format "calling-tracker/v1").
// See docs/import-format.md. Items carry a `key`; importing the same file twice
// updates instead of duplicating.
import { z } from 'zod';
import { RuleError } from './errors';
import { log } from './directory';
import { newId, type Ctx } from './types';

export const FORMAT = 'calling-tracker/v1';

const key = z.string().trim().min(1).max(120);
const name = z.string().trim().min(1).max(200);

export const wardFileSchema = z.object({
  format: z.literal(FORMAT),
  ward: z.string().trim().max(200).optional(),
  organizations: z.array(z.object({ key: key.optional(), name })).default([]),
  callings: z.array(z.object({ key: key.optional(), organization: z.string().trim().min(1), title: name, multiple: z.boolean().default(false) })).default([]),
  people: z.array(z.object({ key: key.optional(), name, notes: z.string().max(4000).default('') })).default([]),
  assignments: z.array(z.object({ person: z.string().trim().min(1), calling: z.string().trim().min(1), since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').optional() })).default([]),
  assignees: z.array(z.object({ key: key.optional(), name, group: z.enum(['calling', 'recording']) })).default([]),
  openCallings: z.array(z.object({ calling: z.string().trim().min(1), note: z.string().max(1000).default('') })).default([]),
});
export type WardFile = z.infer<typeof wardFileSchema>;

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';

const KINDS: Record<string, string> = { string: 'text in quotes', boolean: 'true or false', array: 'a list in [ ]', object: 'an entry in { }' };

/** One problem with the shape of the file, said the way the rest are: which entry, which field, what is wrong. */
function problem(raw: unknown, issue: z.core.$ZodIssue): string {
  const path = issue.path;
  if (path.length === 0) return `This is not a ward file. It must be one JSON object that starts with "format": "${FORMAT}".`;
  const value = path.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined), raw);
  const field = typeof path[path.length - 1] === 'string' ? `"${String(path[path.length - 1])}"` : 'it';
  let where = '';
  if (typeof path[1] === 'number') {
    const entry = (raw as Record<string, unknown[]>)[String(path[0])][path[1]] as Record<string, unknown> | null;
    const called = entry && typeof entry === 'object' ? [entry.name, entry.title, entry.key].find((v) => typeof v === 'string' && v.trim()) : undefined;
    where = `${String(path[0])}, entry ${path[1] + 1}${called ? ` ("${called}")` : ''}: `;
  }
  switch (issue.code) {
    case 'invalid_type':
      return `${where}${field} ${value === undefined ? 'is missing' : `must be ${KINDS[issue.expected] ?? issue.expected}`}.`;
    case 'too_small':
      return `${where}${field} is empty.`;
    case 'too_big':
      return `${where}${field} is too long (at most ${issue.maximum} characters).`;
    case 'invalid_value':
      return `${where}${field} must be ${issue.values.map((v) => `"${String(v)}"`).join(' or ')}.`;
    case 'invalid_format':
      return `${where}${field} must be a date written like 2024-03-10.`;
    default:
      return `${where}${field}: ${issue.message}`;
  }
}

/** `skipped` is only ever counted for current callings: in the file, deliberately not added. */
type Tally = { add: number; update: number; same: number; skipped: number };
export interface ImportPlan {
  ok: boolean;
  errors: string[];
  ward: string | null;
  counts: Record<'organizations' | 'callings' | 'people' | 'assignments' | 'assignees' | 'openCallings', Tally>;
  /** Plain-language lines about what would change, capped for display. */
  changes: string[];
  /** Current callings in the file that are left alone because the tracker ended them or is releasing them. Not problems. */
  leftAlone: string[];
}

interface Resolved {
  organizations: { id: string; name: string }[];
  callings: { id: string; organizationId: string; title: string; multiple: boolean }[];
  people: { id: string; name: string; notes: string }[];
  assignments: { personId: string; callingId: string; since: string | null; label: string }[];
  assignees: { id: string; name: string; group: 'calling' | 'recording' }[];
  openCallings: { callingId: string; note: string; label: string }[];
}

/** Checks the file and works out ids and references without touching the database. */
function resolve(raw: unknown): { errors: string[]; doc?: WardFile; r?: Resolved } {
  const parsed = wardFileSchema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.issues.map((i) => problem(raw, i)) };
  const doc = parsed.data;
  const errors: string[] = [];
  const unique = (kind: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) errors.push(`${kind} "${id}" appears more than once. Give each a different key.`);
      seen.add(id);
    }
  };
  const organizations = doc.organizations.map((o) => ({ id: o.key ?? slug(o.name), name: o.name }));
  unique('Organization', organizations.map((o) => o.id));
  const orgRef = new Map<string, string>();
  for (const o of organizations) {
    orgRef.set(o.id, o.id);
    orgRef.set(o.name.toLowerCase(), o.id);
  }
  const callings = doc.callings.map((c, i) => {
    const organizationId = orgRef.get(c.organization) ?? orgRef.get(c.organization.toLowerCase());
    if (!organizationId) errors.push(`callings, entry ${i + 1} ("${c.title}"): organization "${c.organization}" is not in the file.`);
    return { id: c.key ?? slug(`${c.organization}-${c.title}`), organizationId: organizationId ?? '', title: c.title, multiple: c.multiple };
  });
  unique('Calling', callings.map((c) => c.id));
  const people = doc.people.map((p) => ({ id: p.key ?? slug(p.name), name: p.name, notes: p.notes }));
  unique('Person', people.map((p) => p.id));
  const assignees = doc.assignees.map((a) => ({ id: a.key ?? slug(`${a.group}-${a.name}`), name: a.name, group: a.group }));
  unique('Assignee', assignees.map((a) => a.id));

  const personIds = new Set(people.map((p) => p.id));
  const callingById = new Map(callings.map((c) => [c.id, c]));
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const holders = new Map<string, string[]>();
  const assignments = doc.assignments.map((a, i) => {
    if (!personIds.has(a.person)) errors.push(`assignments, entry ${i + 1}: person "${a.person}" is not in the file. Use the person's key.`);
    const calling = callingById.get(a.calling);
    if (!calling) errors.push(`assignments, entry ${i + 1}: calling "${a.calling}" is not in the file. Use the calling's key.`);
    holders.set(a.calling, [...(holders.get(a.calling) ?? []), a.person]);
    return { personId: a.person, callingId: a.calling, since: a.since ?? null, label: `${personName.get(a.person) ?? a.person} as ${calling?.title ?? a.calling}` };
  });
  for (const [callingId, list] of holders) {
    const calling = callingById.get(callingId);
    if (new Set(list).size !== list.length) errors.push(`Calling "${callingId}" lists the same person twice.`);
    if (calling && !calling.multiple && list.length > 1) errors.push(`"${calling.title}" has ${list.length} people but is not marked "multiple": true.`);
  }
  const openCallings = doc.openCallings.map((o, i) => {
    const calling = callingById.get(o.calling);
    if (!calling) errors.push(`openCallings, entry ${i + 1}: calling "${o.calling}" is not in the file. Use the calling's key.`);
    return { callingId: o.calling, note: o.note, label: calling?.title ?? o.calling };
  });
  return { errors, doc, r: { organizations, callings, people, assignments, assignees, openCallings } };
}

const tally = (): Tally => ({ add: 0, update: 0, same: 0, skipped: 0 });

async function run(ctx: Ctx, raw: unknown, apply: boolean): Promise<ImportPlan> {
  const { errors, doc, r } = resolve(raw);
  const plan: ImportPlan = {
    ok: errors.length === 0,
    errors,
    ward: doc?.ward ?? null,
    counts: { organizations: tally(), callings: tally(), people: tally(), assignments: tally(), assignees: tally(), openCallings: tally() },
    changes: [],
    leftAlone: [],
  };
  if (!r || errors.length) return plan;
  const { db } = ctx;
  const note = (line: string) => plan.changes.length < 200 && plan.changes.push(line);

  const upsert = async <T extends { id: string }>(
    what: keyof ImportPlan['counts'],
    table: string,
    items: T[],
    cols: (item: T) => Record<string, unknown>,
    describe: (item: T) => string,
  ) => {
    const existing = new Map((await db.query(`select * from ${table}`)).map((row) => [row.id as string, row]));
    for (const item of items) {
      const values = cols(item);
      const names = Object.keys(values);
      const row = existing.get(item.id);
      if (!row) {
        plan.counts[what].add++;
        note(`Add ${describe(item)}`);
        if (apply) await db.query(`insert into ${table} (id, ${names.join(', ')}) values ($1, ${names.map((_, i) => `$${i + 2}`).join(', ')})`, [item.id, ...names.map((n) => values[n])]);
      } else if (names.some((n) => row[n] !== values[n])) {
        plan.counts[what].update++;
        note(`Update ${describe(item)}`);
        if (apply) await db.query(`update ${table} set ${names.map((n, i) => `${n} = $${i + 2}`).join(', ')} where id = $1`, [item.id, ...names.map((n) => values[n])]);
      } else {
        plan.counts[what].same++;
      }
    }
  };

  await upsert('organizations', 'organizations', r.organizations, (o) => ({ name: o.name }), (o) => `organization ${o.name}`);
  await upsert('callings', 'callings', r.callings, (c) => ({ organization_id: c.organizationId, title: c.title, multiple: c.multiple }), (c) => `calling ${c.title}`);
  await upsert('people', 'people', r.people, (p) => ({ name: p.name, notes: p.notes }), (p) => `person ${p.name}`);
  await upsert('assignees', 'leaders', r.assignees, (a) => ({ name: a.name, grp: a.group }), (a) => `assignee ${a.name} (${a.group})`);

  const current = await db.query<{ person_id: string; calling_id: string }>('select person_id, calling_id from assignments where ended_on is null');
  const has = new Set(current.map((a) => `${a.person_id}|${a.calling_id}`));
  const multipleById = new Map(r.callings.map((c) => [c.id, c.multiple]));
  // An old file must not quietly undo a release: what the tracker ended, or is releasing now, stays as the tracker has it.
  const ended = new Map<string, string>();
  for (const e of await db.query<{ person_id: string; calling_id: string; ended_on: string }>('select person_id, calling_id, max(ended_on) as ended_on from assignments where ended_on is not null group by person_id, calling_id')) {
    ended.set(`${e.person_id}|${e.calling_id}`, e.ended_on);
  }
  const releasing = new Set(
    (
      await db.query<{ person_id: string; calling_id: string }>(
        "select a.person_id, a.calling_id from changes c join assignments a on a.id = c.assignment_id where c.kind = 'release' and c.status = 'active' and a.ended_on is null",
      )
    ).map((c) => `${c.person_id}|${c.calling_id}`),
  );
  for (const a of r.assignments) {
    const pair = `${a.personId}|${a.callingId}`;
    if (has.has(pair)) {
      plan.counts.assignments.same++;
      if (releasing.has(pair)) plan.leftAlone.push(`${a.label} is being released on the board. The upload does not change that.`);
      continue;
    }
    const endedOn = ended.get(pair);
    if (endedOn && !(a.since && a.since > endedOn)) {
      plan.counts.assignments.skipped++;
      plan.leftAlone.push(`${a.label} ended in the tracker on ${endedOn}. To record it again, add it on the Directory screen.`);
      continue;
    }
    const other = current.find((c) => c.calling_id === a.callingId);
    if (other && !multipleById.get(a.callingId)) {
      plan.errors.push(`${a.label}: the tracker already has someone else in that one-person calling. End that in the directory first.`);
      continue;
    }
    plan.counts.assignments.add++;
    note(`Record ${a.label}`);
    if (apply) await db.query('insert into assignments (id, person_id, calling_id, started_on) values ($1, $2, $3, $4)', [newId(), a.personId, a.callingId, a.since]);
  }

  const live = new Set((await db.query<{ calling_id: string }>("select calling_id from openings where status in ('open', 'in_progress')")).map((o) => o.calling_id));
  for (const o of r.openCallings) {
    if (live.has(o.callingId)) {
      plan.counts.openCallings.same++;
      continue;
    }
    plan.counts.openCallings.add++;
    note(`Add ${o.label} to Open callings`);
    if (apply) await db.query("insert into openings (id, calling_id, status, note, created_at, updated_at) values ($1, $2, 'open', $3, $4, $4)", [newId(), o.callingId, o.note, ctx.now]);
  }
  plan.ok = plan.errors.length === 0;
  return plan;
}

/** What an import would do. Saves nothing. */
export const previewImport = (ctx: Ctx, raw: unknown) => run(ctx, raw, false);

/** Applies an import in one transaction. Refuses, saving nothing, if the file has problems. */
export async function applyImport(ctx: Ctx, raw: unknown): Promise<ImportPlan> {
  const preview = await run(ctx, raw, false);
  if (!preview.ok) throw new RuleError('BAD_FILE', `The file has ${preview.errors.length} problem${preview.errors.length === 1 ? '' : 's'}: ${preview.errors.slice(0, 5).join(' ')}`);
  return ctx.db.tx(async (db) => {
    const t = { ...ctx, db };
    const plan = await run(t, raw, true);
    const c = plan.counts;
    await log(t, 'import', `Imported a ward file: ${c.people.add} people, ${c.callings.add} callings, ${c.assignments.add} current callings added`);
    return plan;
  });
}

/** The directory in the same format, for backup or moving to another database. */
export async function exportWard(ctx: Ctx, ward?: string): Promise<WardFile> {
  const { db } = ctx;
  const [orgs, callings, people, assignments, leaders, openings] = await Promise.all([
    db.query('select * from organizations order by sort, name'),
    db.query('select * from callings where active order by organization_id, title'),
    db.query('select * from people where active order by name'),
    db.query('select * from assignments where ended_on is null order by calling_id, person_id'),
    db.query('select * from leaders where active order by grp, name'),
    db.query("select * from openings where status = 'open' order by created_at"),
  ]);
  return {
    format: FORMAT,
    ...(ward ? { ward } : {}),
    organizations: orgs.map((o) => ({ key: o.id, name: o.name })),
    callings: callings.map((c) => ({ key: c.id, organization: c.organization_id, title: c.title, multiple: !!c.multiple })),
    people: people.map((p) => ({ key: p.id, name: p.name, notes: p.notes })),
    assignments: assignments.map((a) => ({ person: a.person_id, calling: a.calling_id, ...(a.started_on ? { since: a.started_on } : {}) })),
    assignees: leaders.map((l) => ({ key: l.id, name: l.name, group: l.grp })),
    openCallings: openings.map((o) => ({ calling: o.calling_id, note: o.note })),
  };
}
