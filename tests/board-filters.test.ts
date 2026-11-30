// The board's filters (person, calling, hide cards on hold) against the sample ward's real board.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getBoard } from '@/domain/board';
import { seed } from '@/domain/seed';
import { NO_FILTERS, callingOptions, filterBoard, filterSummary, filtersQuery, isFiltered, matchesChange, narrowOptions, optionLabel, parseFilters, personOptions, type BoardFilters } from '@/app/(app)/board/filters';
import { onBoard } from '@/app/(app)/board/model';
import { freshDb } from './helpers';

const NOW = new Date('2026-11-30T12:00:00Z');
let db: Db;
let board: Awaited<ReturnType<typeof getBoard>>;

beforeEach(async () => {
  db = await freshDb();
  await seed(db, NOW);
  board = await getBoard({ db, actor: 'Test', now: NOW });
});

const f = (over: Partial<BoardFilters>): BoardFilters => ({ ...NO_FILTERS, ...over });
const cards = (changes: { personName: string; callingTitle: string; kind: string }[]) => changes.map((c) => `${c.personName} ${c.kind} ${c.callingTitle}`).sort();

describe('the query string', () => {
  it('reads person, calling and hold', () => {
    expect(parseFilters(new URLSearchParams('person=david-nakamura&calling=primary-president&hold=hide'))).toEqual({ person: 'david-nakamura', calling: 'primary-president', hideHeld: true });
    expect(parseFilters(new URLSearchParams(''))).toEqual(NO_FILTERS);
  });

  it('ignores empty and unexpected values', () => {
    expect(parseFilters(new URLSearchParams('person=&calling=%20&hold=yes'))).toEqual(NO_FILTERS);
  });

  it('writes only what is set and keeps other parameters', () => {
    expect(filtersQuery(NO_FILTERS)).toBe('');
    expect(filtersQuery(f({ person: 'david-nakamura' }))).toBe('?person=david-nakamura');
    expect(filtersQuery(f({ calling: 'primary-president', hideHeld: true }), '?tab=x&person=old')).toBe('?tab=x&calling=primary-president&hold=hide');
    expect(filtersQuery(NO_FILTERS, '?person=a&calling=b&hold=hide')).toBe('');
  });

  it('round-trips', () => {
    const all = f({ person: 'p 1', calling: 'c&2', hideHeld: true });
    expect(parseFilters(new URLSearchParams(filtersQuery(all)))).toEqual(all);
  });

  it('knows when anything is filtered', () => {
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered(f({ hideHeld: true }))).toBe(true);
    expect(isFiltered(f({ person: 'x' }))).toBe(true);
  });
});

describe('the options', () => {
  it('lists people and callings once each, sorted by name', () => {
    const people = personOptions(board);
    expect(new Set(people.map((p) => p.id)).size).toBe(people.length);
    expect(people.map((p) => p.label)).toEqual([...people.map((p) => p.label)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    expect(optionLabel(people, 'david-nakamura')).toBe('David Nakamura');
    for (const c of board.changes) expect(people.some((p) => p.id === c.personId)).toBe(true);

    const callings = callingOptions(board);
    expect(new Set(callings.map((c) => c.id)).size).toBe(callings.length);
    expect(optionLabel(callings, 'primary-president')).toBe('Primary President');
    for (const c of board.changes) expect(callings.some((o) => o.id === c.callingId)).toBe(true);
    for (const o of board.openings) expect(callings.some((c) => c.id === o.callingId)).toBe(true);
  });

  it('is empty without a board', () => {
    expect(personOptions(null)).toEqual([]);
    expect(callingOptions(null)).toEqual([]);
    expect(optionLabel([], null)).toBeNull();
  });

  it('narrows as you type, by the start of each word, ignoring case and accents', () => {
    const options = [
      { id: 'a', label: 'David Nakamura' },
      { id: 'b', label: 'Dana Price' },
      { id: 'c', label: 'Ana López' },
      { id: 'd', label: 'Primary President', hint: 'Primary' },
      { id: 'e', label: 'Young Women Advisor', hint: 'Young Women' },
    ];
    expect(narrowOptions(options, '')).toEqual(options);
    expect(narrowOptions(options, '  ').length).toBe(5);
    expect(narrowOptions(options, 'da').map((o) => o.id)).toEqual(['a', 'b']);
    expect(narrowOptions(options, 'NAK').map((o) => o.id)).toEqual(['a']);
    expect(narrowOptions(options, 'dav nak').map((o) => o.id)).toEqual(['a']);
    expect(narrowOptions(options, 'lopez').map((o) => o.id)).toEqual(['c']);
    expect(narrowOptions(options, 'pres').map((o) => o.id)).toEqual(['d']);
    expect(narrowOptions(options, 'zz')).toEqual([]);
  });

  it('puts labels that start with the text first', () => {
    const options = [
      { id: 'a', label: 'Assistant Ward Clerk' },
      { id: 'b', label: 'Ward Clerk' },
    ];
    expect(narrowOptions(options, 'ward').map((o) => o.id)).toEqual(['b', 'a']);
  });
});

describe('filtering the board', () => {
  it('shows everything with no filters', () => {
    const shown = filterBoard(board, NO_FILTERS);
    expect(shown.changes).toEqual(board.changes);
    expect(shown.openings).toEqual(board.openings);
    expect(shown.peopleWithoutCalling).toEqual(board.peopleWithoutCalling);
    expect(shown.heldHidden).toBe(0);
  });

  it('by person: only their cards, calls and releases', () => {
    const shown = filterBoard(board, f({ person: 'david-nakamura' }));
    expect(cards(shown.changes)).toEqual(['David Nakamura call Elders Quorum Secretary', 'David Nakamura call Temple and Family History Consultant', 'David Nakamura release Ward Missionary'].sort());
    expect(shown.changes.every((c) => c.personId === 'david-nakamura')).toBe(true);
  });

  it('by person: includes complete cards', () => {
    const shown = filterBoard(board, f({ person: 'ben-atwood' }));
    expect(shown.changes.length).toBeGreaterThan(0);
    expect(shown.changes.every((c) => c.stage === 'complete')).toBe(true);
  });

  it('by calling: only cards for that calling', () => {
    const shown = filterBoard(board, f({ calling: 'primary-president' }));
    expect(shown.changes.map((c) => c.kind).sort()).toEqual(['call', 'release']);
    expect(shown.changes.every((c) => c.callingId === 'primary-president')).toBe(true);
  });

  it('both together: cards matching both', () => {
    expect(filterBoard(board, f({ person: 'sarah-jensen', calling: 'primary-president' })).changes.map((c) => c.kind)).toEqual(['call']);
    expect(filterBoard(board, f({ person: 'david-nakamura', calling: 'primary-president' })).changes).toEqual([]);
  });

  it('an unknown id shows nothing rather than everything', () => {
    const shown = filterBoard(board, f({ person: 'nobody' }));
    expect(shown.changes).toEqual([]);
    expect(shown.openings).toEqual([]);
    expect(shown.peopleWithoutCalling).toEqual([]);
  });

  it('hides cards on hold and counts them', () => {
    const held = board.changes.filter((c) => c.onHold && onBoard(c));
    expect(held.length).toBe(2);
    const shown = filterBoard(board, f({ hideHeld: true }));
    expect(shown.changes.some((c) => c.onHold)).toBe(false);
    expect(shown.changes.length).toBe(board.changes.length - 2);
    expect(shown.heldHidden).toBe(2);
  });

  it('counts only the hidden cards that match the other filters', () => {
    const held = board.changes.find((c) => c.onHold)!;
    expect(filterBoard(board, f({ hideHeld: true, person: held.personId })).heldHidden).toBe(1);
    expect(filterBoard(board, f({ hideHeld: true, person: 'david-nakamura' })).heldHidden).toBe(0);
  });

  it('narrows the start section by calling', () => {
    const shown = filterBoard(board, f({ calling: 'primary-teacher' }));
    expect(shown.openings.map((o) => o.callingId)).toEqual(['primary-teacher']);
    // People proposed for it: Ana and Hannah are candidates for Primary Teacher.
    const names = shown.peopleWithoutCalling.map((p) => p.name);
    for (const p of shown.peopleWithoutCalling) expect(p.proposals.some((pr: { callingId: string }) => pr.callingId === 'primary-teacher')).toBe(true);
    expect(names.length).toBeLessThan(board.peopleWithoutCalling.length);
  });

  it('narrows the start section by person', () => {
    const candidate = board.openings.flatMap((o) => o.proposals.filter((p) => p.status === 'proposed').map((p) => ({ person: p.personId, opening: o.id })))[0];
    expect(candidate).toBeTruthy();
    const shown = filterBoard(board, f({ person: candidate.person }));
    expect(shown.openings.map((o) => o.id)).toContain(candidate.opening);
    expect(shown.openings.every((o) => o.proposals.some((p) => p.personId === candidate.person))).toBe(true);
    expect(shown.peopleWithoutCalling.every((p) => p.id === candidate.person)).toBe(true);
  });

  it('matchesChange ignores hold', () => {
    const held = board.changes.find((c) => c.onHold)!;
    expect(matchesChange(held, f({ hideHeld: true }))).toBe(true);
  });
});

describe('the summary line', () => {
  const names = { person: 'David Nakamura', calling: 'Primary President' };
  it('says nothing when nothing is filtered', () => {
    expect(filterSummary(NO_FILTERS, names, 0)).toBeNull();
  });
  it('names what is filtered and how many on hold are hidden', () => {
    expect(filterSummary(f({ person: 'x' }), names, 0)).toBe('Showing David Nakamura');
    expect(filterSummary(f({ person: 'x', calling: 'y' }), names, 0)).toBe('Showing David Nakamura · Primary President');
    expect(filterSummary(f({ hideHeld: true }), names, 2)).toBe('2 on hold hidden');
    expect(filterSummary(f({ calling: 'y', hideHeld: true }), names, 0)).toBe('Showing Primary President · 0 on hold hidden');
  });
  it('says so when a picked id is no longer on the board', () => {
    expect(filterSummary(f({ person: 'x' }), { person: null, calling: null }, 0)).toBe('Showing A person no longer on the board');
  });
});
