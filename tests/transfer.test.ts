import { describe, expect, it } from 'vitest';
import sample from '../data/sample-ward.json';
import { getBoard } from '@/domain/board';
import { isEmpty, seed } from '@/domain/seed';
import { applyImport, exportWard, previewImport } from '@/domain/transfer';
import { STAGES } from '@/domain/types';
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

  it('updates a renamed person instead of adding a second one', async () => {
    const db = await freshDb();
    await applyImport(ctxOf(db), sample);
    const edited = structuredClone(sample);
    edited.people[0].name = 'Sarah Jensen-Hale';
    const plan = await applyImport(ctxOf(db), edited);
    expect(plan.counts.people).toEqual({ add: 0, update: 1, same: 29 });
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
    expect(emily.map((c) => `${c.kind}:${c.stage}:${c.response ?? ''}`).sort()).toEqual(['call:hold:thinking', 'release:ready:']);
    expect(board.peopleWithoutCalling.map((p) => p.name)).toContain('Nora Whitlock');
  });
});
