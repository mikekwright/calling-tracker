// The start section's wording and choices, kept free of React so they can be tested.
// The server decides what is allowed; these only keep people from walking into a refusal.
import type { Board, BoardOpening } from '../../ui/api';
import type { FilterOption } from './filters';

export type OpeningProposal = BoardOpening['proposals'][number];
type Person = Board['people'][number];
/** A current calling with when it started. */
export interface Serving {
  title: string;
  since: string | null;
}

/** A calling started less than this many days ago is recent, and proposing its holder for another one warns. */
export const RECENT_DAYS = 365;
const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2023-08-20" becomes "Aug 2023". */
export function monthYear(day: string | null | undefined): string | null {
  const m = day ? /^(\d{4})-(\d{2})/.exec(day) : null;
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

/** Whole days from a start date to today (both "YYYY-MM-DD"); null when the date is not known. */
export function daysBetween(since: string | null | undefined, today: string): number | null {
  if (!since || !/^\d{4}-\d{2}-\d{2}/.test(since)) return null;
  const a = Date.parse(`${since.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / DAY));
}

/** How long someone has served: "5 days", "3 weeks", "4 months", "1 year". */
export function servedFor(days: number): string {
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  if (days < 14) return n(days, 'day');
  if (days < 60) return n(Math.floor(days / 7), 'week');
  if (days < RECENT_DAYS) return n(Math.floor(days / 30.44), 'month');
  return n(Math.floor(days / RECENT_DAYS), 'year');
}

/** The current callings started less than a year ago, newest first, with how long each has been served. */
export function recentCallings(callings: Serving[], today: string): { title: string; days: number; text: string }[] {
  return callings
    .map((c) => ({ title: c.title, days: daysBetween(c.since, today) }))
    .filter((c): c is { title: string; days: number } => c.days !== null && c.days < RECENT_DAYS)
    .sort((a, b) => a.days - b.days)
    .map((c) => ({ ...c, text: `${c.title}, ${servedFor(c.days)}` }));
}

/** The warning shown when someone with a recent calling is proposed. Null when there is nothing to warn about. */
export function recentWarning(name: string, callings: Serving[], today: string): string | null {
  const recent = recentCallings(callings, today);
  if (!recent.length) return null;
  return `${name} has served a short time in ${recent.length === 1 ? 'a calling' : 'callings'}: ${recent.map((c) => c.text).join('; ')}.`;
}

/**
 * The line under a proposal card's title. A distinct calling (one person at a time) with someone
 * serving says that a release is required, and who serves now; when that release is already on
 * the board it says so instead. A calling several people serve in just needs a person.
 */
export function releaseLine(o: Pick<BoardOpening, 'distinct' | 'holders'>): { required: boolean; text: string } {
  if (!o.distinct) return { required: false, text: 'A person is needed' };
  const h = o.holders[0];
  if (!h) return { required: false, text: 'Nobody serves in it now' };
  if (h.releasing) return { required: false, text: `${h.name}'s release is on the board` };
  const since = monthYear(h.since);
  return { required: true, text: `Release required: ${h.name}${since ? ` (since ${since})` : ''}` };
}

/** Why Start cannot be used yet, or null when it can. */
export function startBlock(o: Pick<BoardOpening, 'proposals'>): string | null {
  return o.proposals.some((p) => p.status === 'proposed') ? null : 'Add a name to start';
}

/** Open again because the person called to it declined. */
export const returned = (o: Pick<BoardOpening, 'proposals'>) => o.proposals.some((p) => p.status === 'declined');

/** Proposal cards in order: a calling back after a decline first, then the rest as they came. */
export function orderOpenings<T extends Pick<BoardOpening, 'proposals'>>(list: T[]): T[] {
  return [...list.filter(returned), ...list.filter((o) => !returned(o))];
}

const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/**
 * Who can be added to a proposal card: the ward's active people, less anyone already proposed
 * or who declined it, anyone serving in it, and anyone already being called to it. The hint says
 * what they serve in now, and warns when one of those callings is recent.
 */
export function nameOptions(board: Pick<Board, 'people' | 'changes' | 'today'>, o: Pick<BoardOpening, 'callingId' | 'holders' | 'proposals'>): (FilterOption & { warn: boolean })[] {
  const out = new Set<string>([...o.proposals.map((p) => p.personId), ...o.holders.map((h) => h.personId)]);
  for (const c of board.changes) if (c.kind === 'call' && c.status === 'active' && c.callingId === o.callingId) out.add(c.personId);
  return board.people
    .filter((p) => !out.has(p.id))
    .map((p: Person) => {
      const recent = recentCallings(p.callings, board.today);
      const hint = recent.length ? `Recent: ${recent.map((c) => c.text).join('; ')}` : p.callings.length ? p.callings.map((c) => c.title).join(', ') : 'No calling';
      return { id: p.id, label: p.name, hint, warn: recent.length > 0 };
    })
    .sort(byLabel);
}

/**
 * What Add calling offers: active callings not already in Proposals. A dismissed calling is
 * included (picking it brings it back). A distinct calling someone is already being called to is
 * left out, since nobody else can be called to it until that is done.
 */
export function addCallingOptions(board: Pick<Board, 'callings' | 'openings' | 'changes'>): (FilterOption & { dismissedOpeningId: string | null })[] {
  const inProposals = new Set(board.openings.map((o) => o.callingId));
  const beingCalled = new Set(board.changes.filter((c) => c.kind === 'call' && c.status === 'active').map((c) => c.callingId));
  return board.callings
    .filter((c) => !inProposals.has(c.id) && (c.multiple || !beingCalled.has(c.id)))
    .map((c) => ({
      id: c.id,
      label: c.title,
      hint: [c.organization, c.dismissedOpeningId ? 'Dismissed' : c.multiple ? `${c.holders.length} serving` : c.holders[0] ? `${c.holders[0].name} serves now` : 'Nobody serves now'].filter(Boolean).join(' · '),
      dismissedOpeningId: c.dismissedOpeningId,
    }))
    .sort(byLabel);
}
