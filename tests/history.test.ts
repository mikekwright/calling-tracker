// Every change to data writes a history event with who did it. The first
// group checks the rule functions; the second walks the API's route table so a
// new data-changing route cannot be added without history.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { addPersonNote, hidePerson, removeCalling, updateLeader } from '@/domain/directory';
import { leaveVacant, moveChanges, openCalling, propose, putOnHold, recordResponse, releaseOnly, selectProposal } from '@/domain/workflow';
import type { Ctx } from '@/domain/types';
import { handle } from '@/server/api';
import { expectRule, freshDb, tinyWard } from './helpers';

type Ward = Awaited<ReturnType<typeof tinyWard>>;
interface EventRow {
  id: number;
  actor: string;
  action: string;
  summary: string;
  change_id: string | null;
  person_id: string | null;
  calling_id: string | null;
}

let db: Db;
let ctx: Ctx;
let a: Ward['a'];

const lastId = async () => Number((await db.query<{ n: number }>('select coalesce(max(id), 0)::int as n from events'))[0].n);
const eventsAfter = (id: number) => db.query<EventRow>('select * from events where id > $1 order by id', [id]);

/** Runs one action and returns the events it wrote. */
async function eventsFrom(action: () => Promise<unknown>) {
  const before = await lastId();
  await action();
  return eventsAfter(before);
}

async function select(person: string, calling: string) {
  const p = await propose(ctx, { personId: person, callingId: calling });
  return (await selectProposal(ctx, p.id)).changeIds;
}

beforeEach(async () => {
  db = await freshDb();
  ({ ctx, a } = await tinyWard(db));
});

describe('history from the rule functions', () => {
  it('renaming an assignee writes an event naming both names', async () => {
    const rows = await eventsFrom(() => updateLeader(ctx, 'bishop', { name: 'Bishop Hale' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'Tester', action: 'leader.update', summary: 'Renamed assignee Bishop Hall to Bishop Hale' });
  });

  it('changing an assignee`s group writes an event', async () => {
    const rows = await eventsFrom(() => updateLeader(ctx, 'clerk', { group: 'calling' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'Tester', action: 'leader.update', summary: 'Moved assignee Clerk Lee to the calling group' });
  });

  it('deactivating and reactivating an assignee each write an event', async () => {
    const off = await eventsFrom(() => updateLeader(ctx, 'clerk', { active: false }));
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ actor: 'Tester', action: 'leader.update', summary: 'Deactivated assignee Clerk Lee' });
    const on = await eventsFrom(() => updateLeader(ctx, 'clerk', { active: true }));
    expect(on.map((r) => r.summary)).toEqual(['Reactivated assignee Clerk Lee']);
  });

  it('one edit that changes several things about an assignee says all of them in one event', async () => {
    const rows = await eventsFrom(() => updateLeader(ctx, 'clerk', { name: 'Clerk Lowe', group: 'calling', active: false }));
    expect(rows.map((r) => r.summary)).toEqual(['Renamed assignee Clerk Lee to Clerk Lowe; moved to the calling group; deactivated']);
  });

  it('an assignee edit that changes nothing writes no event', async () => {
    const rows = await eventsFrom(() => updateLeader(ctx, 'clerk', { name: 'Clerk Lee', group: 'recording', active: true }));
    expect(rows).toEqual([]);
  });

  it('a note on a person writes an event that names the person and not the note', async () => {
    const rows = await eventsFrom(() => addPersonNote(ctx, { personId: 'eve', body: 'Prefers weekday evenings for visits' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'Tester', action: 'person.note', summary: "Added a note to Eve Elm's record", person_id: 'eve' });
    const everything = JSON.stringify(await db.query('select * from events'));
    expect(everything).not.toContain('weekday');
    expect((await db.query('select body from person_notes where person_id = $1', ['eve']))[0].body).toBe('Prefers weekday evenings for visits');
  });

  it('a note for someone who is not in the directory is refused, and writes nothing', async () => {
    const before = await lastId();
    await expectRule(addPersonNote(ctx, { personId: 'nobody', body: 'A stray note' }), 'NOT_FOUND');
    expect(await eventsAfter(before)).toEqual([]);
  });

  it('a decline writes one event for the person, and the reason stays out of history', async () => {
    const changeIds = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    const rows = await eventsFrom(() => recordResponse(ctx, { changeIds, outcome: 'declined', reason: 'Travels for work until summer' }));
    expect(rows.map((r) => r.action)).toEqual(['call.decline']);
    expect(JSON.stringify(await db.query('select * from events'))).not.toContain('Travels');
    expect(await db.query("select id from person_notes where person_id = 'dot' and kind = 'declined'")).toHaveLength(1);
  });

  it('changing details through a move that stays in the same stage writes an event', async () => {
    const changeIds = await select('dot', 'organist');
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    await updateLeader(ctx, 'clerk', { group: 'calling' });
    const rows = await eventsFrom(() => moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'clerk', appointmentAt: 'Sunday after church' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'Tester', action: 'change.update', summary: "Updated details on Dot Dunn's call as Ward Organist", change_id: changeIds[0], person_id: 'dot' });
    expect((await db.query('select schedule_leader_id, appointment_at from changes where id = $1', [changeIds[0]]))[0]).toEqual({ schedule_leader_id: 'clerk', appointment_at: 'Sunday after church' });
  });

  it('a response on a release that stays in its stage writes an event', async () => {
    const { changeIds } = await releaseOnly(ctx, { personId: 'ann', assignmentIds: [a.annTeacher] });
    await moveChanges(ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    await moveChanges(ctx, { changeIds, stage: 'ready' });
    const rows = await eventsFrom(() => recordResponse(ctx, { changeIds, outcome: 'accepted', announceOn: '2026-12-13' }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'Tester', action: 'change.update', summary: "Updated details on Ann Able's release as Primary Teacher", change_id: changeIds[0] });
    expect((await db.query('select announce_on from changes where id = $1', [changeIds[0]]))[0].announce_on).toBe('2026-12-13');
  });
});

// ---------- every data-changing route ----------

interface Step {
  path: string;
  body?: unknown;
}
/** How to call each data-changing route once so that it succeeds. `prepare` sets the ward up and returns the request. */
const WALK: Record<string, (w: { ctx: Ctx; a: Ward['a'] }) => Promise<Step>> = {
  'POST proposals': async () => ({ path: 'proposals', body: { personId: 'dot', callingId: 'organist' } }),
  'POST proposals/:id/select': async (w) => ({ path: `proposals/${(await propose(w.ctx, { personId: 'dot', callingId: 'organist' })).id}/select` }),
  'DELETE proposals/:id': async (w) => ({ path: `proposals/${(await propose(w.ctx, { personId: 'dot', callingId: 'organist' })).id}` }),
  'POST openings': async () => ({ path: 'openings', body: { callingId: 'organist', note: 'Needed by January' } }),
  'POST openings/:id/vacant': async (w) => ({ path: `openings/${(await openCalling(w.ctx, { callingId: 'organist' })).id}/vacant` }),
  'POST openings/:id/restore': async (w) => {
    const { id } = await openCalling(w.ctx, { callingId: 'organist' });
    await leaveVacant(w.ctx, id);
    return { path: `openings/${id}/restore` };
  },
  'POST releases': async (w) => ({ path: 'releases', body: { personId: 'ann', assignmentIds: [w.a.annTeacher] } }),
  'POST changes/move': async () => ({ path: 'changes/move', body: { changeIds: await select('dot', 'organist'), stage: 'schedule', leaderId: 'bishop' } }),
  'POST changes/advance': async () => ({ path: 'changes/advance', body: { changeIds: await select('dot', 'organist'), leaderId: 'bishop' } }),
  'POST changes/response': async (w) => {
    const changeIds = await select('dot', 'organist');
    await moveChanges(w.ctx, { changeIds, stage: 'schedule', leaderId: 'bishop' });
    return { path: 'changes/response', body: { changeIds, outcome: 'accepted', announceOn: '2026-12-06' } };
  },
  'PATCH changes/:id': async () => ({ path: `changes/${(await select('dot', 'organist'))[0]}`, body: { note: 'Asked to start in the new year' } }),
  'POST changes/:id/cancel': async () => ({ path: `changes/${(await select('dot', 'organist'))[0]}/cancel` }),
  'POST changes/hold': async () => ({ path: 'changes/hold', body: { changeIds: await select('dot', 'organist'), note: 'Waiting for the new year' } }),
  'POST changes/unhold': async (w) => {
    const changeIds = await select('dot', 'organist');
    await putOnHold(w.ctx, { changeIds, note: 'Waiting for the new year' });
    return { path: 'changes/unhold', body: { changeIds, note: 'The new year is here' } };
  },
  'POST organizations': async () => ({ path: 'organizations', body: { name: 'Sunday School' } }),
  'POST callings': async () => ({ path: 'callings', body: { organizationId: 'music', title: 'Choir Director' } }),
  'POST callings/new': async () => ({ path: 'callings/new', body: { organizationName: 'Sunday School', title: 'Course Teacher', multiple: true } }),
  'POST callings/:id/remove': async () => ({ path: 'callings/organist/remove' }),
  'POST callings/:id/restore': async (w) => {
    await removeCalling(w.ctx, 'organist');
    return { path: 'callings/organist/restore' };
  },
  'PATCH callings/:id': async () => ({ path: 'callings/organist', body: { title: 'Ward Pianist' } }),
  'POST people': async () => ({ path: 'people', body: { name: 'Gus Grove' } }),
  'PATCH people/:id': async () => ({ path: 'people/eve', body: { name: 'Eve Elmwood' } }),
  'POST people/:id/notes': async () => ({ path: 'people/eve/notes', body: { body: 'Prefers weekday evenings for visits' } }),
  'POST people/:id/hide': async () => ({ path: 'people/eve/hide', body: { note: 'Away at school until June' } }),
  'POST people/:id/unhide': async ({ ctx }) => {
    await hidePerson(ctx, 'dot', { note: 'Caring for a parent' });
    return { path: 'people/dot/unhide', body: { note: 'Ready for a calling again' } };
  },
  'POST leaders': async () => ({ path: 'leaders', body: { name: 'Brother Reed', group: 'calling' } }),
  'PATCH leaders/:id': async () => ({ path: 'leaders/clerk', body: { active: false } }),
  'POST assignments': async () => ({ path: 'assignments', body: { personId: 'dot', callingId: 'organist' } }),
  'POST assignments/:id/end': async (w) => ({ path: `assignments/${w.a.calTeacher}/end`, body: {} }),
  'POST import': async () => ({ path: 'import', body: { format: 'calling-tracker/v1', people: [{ key: 'fay', name: 'Fay Fenn' }] } }),
};

/**
 * The data-changing routes, read from the route table's source: every entry
 * whose method is not GET. The sign-in routes (under auth/, in passkeys.ts)
 * change sessions and credentials, not ward data, and are not part of the walk.
 */
function routesInSource(): string[] {
  const source = readFileSync(fileURLToPath(new URL('../src/server/api.ts', import.meta.url)), 'utf8');
  const table = source.slice(source.indexOf('const routes: Route[] = ['), source.indexOf('...authRoutes'));
  return [...table.matchAll(/\[\s*'([A-Z]+)',\s*'([^']+)',\s*'(?:public|viewer|editor|admin)'/g)]
    .filter((m) => m[1] !== 'GET' && !m[2].startsWith('auth/'))
    .map((m) => `${m[1]} ${m[2]}`);
}

const send = async (method: string, path: string, body?: unknown) => {
  const res = await handle(
    new Request(`http://localhost/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    path.split('?')[0].split('/'),
    db,
  );
  return { status: res.status, data: (await res.json()) as any };
};

describe('history from every data-changing API route', () => {
  beforeAll(() => {
    process.env.AUTH_MODE = 'dev';
  });

  it('finds the route table', () => {
    // Guards the walk itself: if the table moves or changes shape, this fails rather than the walk passing on nothing.
    const found = routesInSource();
    expect(found.length).toBeGreaterThanOrEqual(23);
    expect(found).toContain('POST proposals');
    expect(found).toContain('PATCH changes/:id');
    expect(found).toContain('POST import');
  });

  it('has a step in the walk for every route, and no steps for routes that are gone', () => {
    // A new route fails here until it is added to WALK, where it must then prove it writes history.
    expect(Object.keys(WALK).sort()).toEqual(routesInSource().sort());
  });

  for (const [route, prepare] of Object.entries(WALK)) {
    it(`${route} writes an event with the signed-in person as actor`, async () => {
      const step = await prepare({ ctx, a });
      const before = await lastId();
      const res = await send(route.split(' ')[0], step.path, step.body);
      expect(res.status, JSON.stringify(res.data)).toBe(200);
      const rows = await eventsAfter(before);
      expect(rows.length, `${route} wrote no history event`).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.actor).toBe('Local tester');
        expect(row.summary).not.toBe('');
      }
    });
  }

  it('a refused request writes no event', async () => {
    const before = await lastId();
    expect((await send('PATCH', 'leaders/nobody', { active: false })).status).toBe(404);
    expect((await send('POST', 'people/nobody/notes', { body: 'A stray note' })).status).toBe(404);
    expect((await send('POST', 'people', { name: '   ' })).status).toBe(422);
    expect(await eventsAfter(before)).toEqual([]);
  });

  it('previewing an import changes nothing and writes no event', async () => {
    const before = await lastId();
    expect((await send('POST', 'import?dryRun=1', { format: 'calling-tracker/v1', people: [{ key: 'fay', name: 'Fay Fenn' }] })).status).toBe(200);
    expect(await eventsAfter(before)).toEqual([]);
  });
});
