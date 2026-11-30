import { describe, expect, it } from 'vitest';
import sample from '../data/sample-ward.json';
import { getBoard } from '@/domain/board';
import { isEmpty, seed } from '@/domain/seed';
import { applyImport, exportWard, previewImport } from '@/domain/transfer';
import { STAGES } from '@/domain/types';
import { EXAMPLE } from '../src/app/(app)/directory/example';
import { NOW, ctxOf, expectRule, freshDb } from './helpers';

describe('JSON import and export', () => {
  it('previews without saving, then imports the sample ward', async () => {
    const db = await freshDb();
    const preview = await previewImport(ctxOf(db), sample);
    expect(preview.ok).toBe(true);
    expect(preview.counts.people.add).toBe(30);
    expect(await isEmpty(db)).toBe(true);
    const done = await applyImport(ctxOf(db), sample);
    expect(done.counts.callings.add).toBe(25);
    expect(done.counts.assignments.add).toBe(25);
    expect(done.counts.openCallings.add).toBe(1);
  });

  it('changes nothing when the same file is imported twice', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), sample);
    const again = await applyImport(ctxOf(db), sample);
    for (const t of Object.values(again.counts)) expect(t.add + t.update).toBe(0);
  });

  it('exports a file that imports back with no differences', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), sample);
    const out = await exportWard(ctxOf(db), 'Round trip');
    const again = await previewImport(ctxOf(db), out);
    expect(again.ok).toBe(true);
    for (const t of Object.values(again.counts)) expect(t.add + t.update).toBe(0);
    const other = await freshDb();
    expect((await applyImport(ctxOf(other), out)).counts.people.add).toBe(30);
  });

  it('exports the same directory the test-data file describes, from an empty database', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), sample);
    const out = await exportWard(ctxOf(db));
    // Order is the export's own; nothing else may differ.
    const sorted = (list: object[]) => list.map((item) => JSON.stringify(Object.entries(item).sort())).sort();
    expect(sorted(out.organizations)).toEqual(sorted(sample.organizations));
    expect(sorted(out.callings)).toEqual(sorted(sample.callings));
    expect(sorted(out.people)).toEqual(sorted(sample.people));
    expect(sorted(out.assignments)).toEqual(sorted(sample.assignments));
    expect(sorted(out.assignees)).toEqual(sorted(sample.assignees));
    expect(sorted(out.openCallings)).toEqual(sorted(sample.openCallings));
    // And the copy made from the export exports the same again.
    const other = await freshDb();
    await applyImport(ctxOf(other), out);
    expect(await exportWard(ctxOf(other))).toEqual(out);
  });

  it('accepts the example offered on the Import and export screen', async () => {
    const db = await freshDb();
    const plan = await applyImport(ctxOf(db), EXAMPLE);
    expect(plan.counts).toMatchObject({ organizations: { add: 2 }, callings: { add: 3 }, people: { add: 3 }, assignments: { add: 2 }, assignees: { add: 2 }, openCallings: { add: 1 } });
    for (const t of Object.values((await previewImport(ctxOf(db), EXAMPLE)).counts)) expect(t.add + t.update).toBe(0);
  });

  it('updates a renamed person instead of adding a second one', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), sample);
    const edited = structuredClone(sample);
    edited.people[0].name = 'Sarah Jensen-Hale';
    const plan = await applyImport(ctxOf(db), edited);
    expect(plan.counts.people).toEqual({ add: 0, update: 1, same: 29, skipped: 0 });
  });

  it('refuses a file with unknown references and names the problem', async () => {
    const db = await freshDb();
    const bad = { format: 'calling-tracker/v1', organizations: [{ name: 'Primary' }], callings: [{ key: 'teacher', organization: 'Primary', title: 'Teacher' }], people: [{ key: 'ann', name: 'Ann Able' }, { key: 'bea', name: 'Bea Birch' }], assignments: [{ person: 'ann', calling: 'teacher' }, { person: 'bea', calling: 'teacher' }, { person: 'zed', calling: 'nowhere' }] };
    const preview = await previewImport(ctxOf(db), bad);
    expect(preview.ok).toBe(false);
    expect(preview.errors.join('\n')).toContain('person "zed" is not in the file');
    expect(preview.errors.join('\n')).toContain('calling "nowhere" is not in the file');
    expect(preview.errors.join('\n')).toContain('not marked "multiple": true');
    await expectRule(applyImport(ctxOf(db), bad), 'BAD_FILE');
    expect(await isEmpty(db)).toBe(true);
  });

  it('refuses a file in the wrong format', async () => {
    const db = await freshDb();
    expect((await previewImport(ctxOf(db), { format: 'something-else' })).ok).toBe(false);
  });

  it('names the entry and the field when the file has the wrong shape', async () => {
    const db = await freshDb();
    const bad = { format: 'calling-tracker/v2', people: [{ key: 'ann', name: 'Ann Able' }, { key: 'bea' }, { name: 7 }], assignees: [{ name: 'Clerk Lee', group: 'clerks' }], assignments: [{ person: 'ann', calling: 'x', since: 'March' }], callings: 'none' };
    expect((await previewImport(ctxOf(db), bad)).errors.sort()).toEqual([
      '"callings" must be a list in [ ].',
      '"format" must be "calling-tracker/v1".',
      'assignees, entry 1 ("Clerk Lee"): "group" must be "calling" or "recording".',
      'assignments, entry 1: "since" must be a date written like 2024-03-10.',
      'people, entry 2 ("bea"): "name" is missing.',
      'people, entry 3: "name" must be text in quotes.',
    ]);
    for (const notAFile of [null, [], 'text', 5]) expect((await previewImport(ctxOf(db), notAFile)).errors).toEqual(['This is not a ward file. It must be one JSON object that starts with "format": "calling-tracker/v1".']);
    expect((await previewImport(ctxOf(db), { format: 'calling-tracker/v1', people: [null, { name: ' ' }] })).errors).toEqual(['people, entry 1: it must be an entry in { }.', 'people, entry 2: "name" is empty.']);
    expect(await isEmpty(db)).toBe(true);
  });

  it('refuses a current calling when someone else already holds that one-person calling', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), EXAMPLE);
    const other = { ...EXAMPLE, assignments: [{ person: 'ann-able', calling: 'primary-president' }] };
    const preview = await previewImport(ctxOf(db), other);
    expect(preview.ok).toBe(false);
    expect(preview.errors).toEqual(['Ann Able as Primary President: the tracker already has someone else in that one-person calling. End that in the directory first.']);
    await expectRule(applyImport(ctxOf(db), other), 'BAD_FILE');
  });
});

describe('an upload does not undo a release', () => {
  const pairs = (plan: { leftAlone: string[] }) => plan.leftAlone;

  it('leaves alone the callings the sample data released, and adds nothing', async () => {
    const db = await freshDb();
    await seed(db, NOW);
    const before = await db.query('select id from assignments');
    const preview = await previewImport(ctxOf(db), sample);
    expect(preview.ok).toBe(true);
    for (const t of Object.values(preview.counts)) expect(t.add + t.update).toBe(0);
    expect(preview.counts.assignments.skipped).toBe(2);
    expect(preview.changes).toEqual([]);
    const ended = pairs(preview).filter((l) => l.includes('ended in the tracker'));
    expect(ended).toHaveLength(2);
    expect(ended[0]).toMatch(/^Ben Atwood as Assistant Ward Clerk ended in the tracker on \d{4}-\d{2}-\d{2}\. To record it again, add it on the Directory screen\.$/);
    expect(ended[1]).toMatch(/^Dana Price as Nursery Leader ended in the tracker on /);
    const done = await applyImport(ctxOf(db), sample);
    expect(done.counts.assignments).toMatchObject({ add: 0, skipped: 2 });
    expect(await db.query('select id from assignments')).toHaveLength(before.length);
  });

  it('adds it as a new term when the file gives a later since date', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), EXAMPLE);
    await db.query("update assignments set ended_on = '2025-06-01' where person_id = 'bea-birch' and calling_id = 'primary-president'");
    const file = (since?: string) => ({ ...EXAMPLE, assignments: [{ person: 'bea-birch', calling: 'primary-president', ...(since ? { since } : {}) }] });
    for (const notLater of [undefined, '2024-03-10', '2025-06-01']) {
      const plan = await previewImport(ctxOf(db), file(notLater));
      expect(plan.counts.assignments, String(notLater)).toEqual({ add: 0, update: 0, same: 0, skipped: 1 });
      expect(plan.leftAlone).toEqual(['Bea Birch as Primary President ended in the tracker on 2025-06-01. To record it again, add it on the Directory screen.']);
      expect(plan.ok).toBe(true);
    }
    const later = await applyImport(ctxOf(db), file('2025-09-07'));
    expect(later.counts.assignments).toEqual({ add: 1, update: 0, same: 0, skipped: 0 });
    expect(later.leftAlone).toEqual([]);
    expect(await db.query("select started_on from assignments where person_id = 'bea-birch' and ended_on is null")).toEqual([{ started_on: '2025-09-07' }]);
  });

  it('leaves a release that is on the board alone, and says so', async () => {
    const db = await freshDb();
    await seed(db, NOW);
    const inProgress = await db.query<{ name: string; title: string }>(
      "select p.name, k.title from changes c join assignments a on a.id = c.assignment_id join people p on p.id = a.person_id join callings k on k.id = a.calling_id where c.kind = 'release' and c.status = 'active' and a.ended_on is null",
    );
    expect(inProgress.length).toBeGreaterThan(0);
    const plan = await applyImport(ctxOf(db), sample);
    for (const r of inProgress) expect(plan.leftAlone).toContain(`${r.name} as ${r.title} is being released on the board. The upload does not change that.`);
    expect(plan.counts.assignments.add).toBe(0);
    const still = await db.query("select c.id from changes c join assignments a on a.id = c.assignment_id where c.kind = 'release' and c.status = 'active' and a.ended_on is null");
    expect(still).toHaveLength(inProgress.length);
  });
});

describe('sample data', () => {
  it('fills every stage, with a decline in history, someone thinking, and a split card', async () => {
    const db = await freshDb();
    await seed(db, NOW);
    const board = await getBoard(ctxOf(db));
    for (const stage of STAGES) expect(board.changes.some((c) => c.stage === stage), `a card in ${stage}`).toBe(true);
    const teacher = board.openings.find((o) => o.callingId === 'primary-teacher')!;
    expect(teacher.proposals.map((p) => `${p.name}:${p.status}`)).toEqual(['Megan Cho:declined', 'Ana Lopez:proposed', 'Hannah Reyes:proposed']);
    // Three of these opened by themselves when a one-person calling's holder started being released.
    expect(board.openings.map((o) => o.title).sort()).toEqual(['Building Representative', 'Nursery Leader', 'Primary Teacher', 'Sunday School First Counselor', 'Sunday School Teacher', 'Ward Choir Director', 'Ward Organist']);
    const emily = board.changes.filter((c) => c.personId === 'emily-carter');
    expect(emily.map((c) => `${c.kind}:${c.stage}:${c.response ?? ''}:${c.onHold}`).sort()).toEqual(['call:schedule:thinking:true', 'release:ready::false']);
    // A call and a release on hold, each with its note.
    const held = board.changes.filter((c) => c.onHold);
    expect(held.map((c) => `${c.kind}:${c.personName}:${c.stage}`).sort()).toEqual(['call:Emily Carter:schedule', 'release:Rachel Pratt:ready']);
    expect(held.every((c) => c.holdNote)).toBe(true);
    expect(board.peopleWithoutCalling.map((p) => p.name)).toContain('Nora Whitlock');
  });
});
