// The board's filters: by person, by calling, and hiding cards on hold. Pure functions only, so the
// rules are tested on their own; the filter bar and the board screen call them.
// Filters live in the address (?person=<id>&calling=<id>&hold=hide) and change nothing in the data.
import type { Board, BoardChange, BoardOpening } from '../../ui/api';
import { onBoard } from './model';

export interface BoardFilters {
  /** a person's id, or null for All */
  person: string | null;
  /** a calling's id, or null for All */
  calling: string | null;
  /** hide cards on hold */
  hideHeld: boolean;
}

export const NO_FILTERS: BoardFilters = { person: null, calling: null, hideHeld: false };

/** Reads the filters from the query string. Anything unexpected is ignored. */
export function parseFilters(params: { get(key: string): string | null }): BoardFilters {
  const id = (key: string) => {
    const v = params.get(key)?.trim();
    return v ? v : null;
  };
  return { person: id('person'), calling: id('calling'), hideHeld: params.get('hold') === 'hide' };
}

/**
 * The query string for these filters, keeping any other parameters as they were.
 * Returns '' when nothing is left, otherwise a string starting with '?'.
 */
export function filtersQuery(filters: BoardFilters, current = ''): string {
  const params = new URLSearchParams(current);
  for (const key of ['person', 'calling', 'hold']) params.delete(key);
  if (filters.person) params.set('person', filters.person);
  if (filters.calling) params.set('calling', filters.calling);
  if (filters.hideHeld) params.set('hold', 'hide');
  const text = params.toString();
  return text ? `?${text}` : '';
}

export const isFiltered = (f: BoardFilters) => !!(f.person || f.calling || f.hideHeld);

// ---------- what can be picked ----------

export interface FilterOption {
  id: string;
  label: string;
  /** a second line in the list, such as the calling's organization */
  hint?: string;
}

const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/** Everyone who can be picked: the ward's active people, and anyone else with a card on the board. */
export function personOptions(board: Pick<Board, 'people' | 'changes' | 'peopleWithoutCalling'> | null): FilterOption[] {
  const map = new Map<string, FilterOption>();
  for (const p of board?.people ?? []) map.set(p.id, { id: p.id, label: p.name });
  for (const p of board?.peopleWithoutCalling ?? []) if (!map.has(p.id)) map.set(p.id, { id: p.id, label: p.name });
  for (const c of board?.changes ?? []) if (!map.has(c.personId) && c.personName) map.set(c.personId, { id: c.personId, label: c.personName });
  return [...map.values()].sort(byLabel);
}

/** Every calling that can be picked: the ward's active callings, and any other calling with a card or an opening. */
export function callingOptions(board: Pick<Board, 'callings' | 'changes' | 'openings'> | null): FilterOption[] {
  const map = new Map<string, FilterOption>();
  for (const c of board?.callings ?? []) map.set(c.id, { id: c.id, label: c.title, hint: c.organization });
  for (const o of board?.openings ?? []) if (!map.has(o.callingId) && o.title) map.set(o.callingId, { id: o.callingId, label: o.title, hint: o.organization });
  for (const c of board?.changes ?? []) if (!map.has(c.callingId) && c.callingTitle) map.set(c.callingId, { id: c.callingId, label: c.callingTitle, hint: c.organization });
  return [...map.values()].sort(byLabel);
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The options that match what was typed: every word typed must start a word of the label
 * (or of its hint), so "dav nak" finds David Nakamura and "prim pres" finds Primary President.
 * Options whose label starts with the text come first.
 */
export function narrowOptions(options: FilterOption[], typed: string): FilterOption[] {
  const text = fold(typed);
  if (!text) return options;
  const words = text.split(' ');
  const scored: { o: FilterOption; rank: number }[] = [];
  for (const o of options) {
    const label = fold(o.label);
    const haystack = `${label} ${fold(o.hint ?? '')}`.split(/[\s\-/(),.]+/).filter(Boolean);
    if (!words.every((w) => haystack.some((h) => h.startsWith(w)))) continue;
    scored.push({ o, rank: label.startsWith(text) ? 0 : 1 });
  }
  return scored.sort((a, b) => a.rank - b.rank).map((s) => s.o);
}

export const optionLabel = (options: FilterOption[], id: string | null) => (id ? (options.find((o) => o.id === id)?.label ?? null) : null);

// ---------- what is shown ----------

/** Whether a change matches the person and calling filters (hiding cards on hold aside). */
export const matchesChange = (c: BoardChange, f: BoardFilters) => (!f.person || c.personId === f.person) && (!f.calling || c.callingId === f.calling);

export interface FilteredBoard {
  /** the changes to draw */
  changes: BoardChange[];
  /** cards that match the filters but are on hold and hidden */
  heldHidden: number;
  openings: BoardOpening[];
  peopleWithoutCalling: Board['peopleWithoutCalling'];
}

/**
 * The board as the filters show it.
 * - Cards: those for the person and the calling picked; cards on hold left out when hidden.
 * - Open callings: the calling filter keeps that calling; the person filter keeps callings the
 *   person is proposed for (or declined, since the card still names them).
 * - People without a calling: the person filter keeps that person; the calling filter keeps
 *   people proposed for that calling.
 */
export function filterBoard(board: Pick<Board, 'changes' | 'openings' | 'peopleWithoutCalling'>, f: BoardFilters): FilteredBoard {
  const matching = board.changes.filter((c) => matchesChange(c, f));
  const changes = f.hideHeld ? matching.filter((c) => !c.onHold) : matching;
  const heldHidden = f.hideHeld ? matching.filter((c) => c.onHold && onBoard(c)).length : 0;
  const openings = board.openings.filter((o) => (!f.calling || o.callingId === f.calling) && (!f.person || o.proposals.some((p) => p.personId === f.person)));
  const peopleWithoutCalling = board.peopleWithoutCalling.filter((p) => (!f.person || p.id === f.person) && (!f.calling || p.proposals.some((pr: { callingId: string }) => pr.callingId === f.calling)));
  return { changes, heldHidden, openings, peopleWithoutCalling };
}

/**
 * The line near the filters that says what is filtered, e.g.
 * "Showing David Nakamura · Primary President · 2 on hold hidden". Null when nothing is filtered.
 */
export function filterSummary(f: BoardFilters, names: { person: string | null; calling: string | null }, heldHidden: number): string | null {
  if (!isFiltered(f)) return null;
  const parts: string[] = [];
  if (f.person) parts.push(names.person ?? 'A person no longer on the board');
  if (f.calling) parts.push(names.calling ?? 'A calling no longer on the board');
  const held = f.hideHeld ? `${heldHidden} on hold hidden` : null;
  if (!parts.length) return held;
  return [`Showing ${parts.join(' · ')}`, held].filter(Boolean).join(' · ');
}
