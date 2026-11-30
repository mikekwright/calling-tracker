// How the board's changes are grouped into cards, plus small wording helpers.
// A card is never stored: it is the changes of one person (or one calling) that share a stage.
import { COLUMNS, STAGE_NAMES } from '@/domain/stages';
import type { Stage } from '@/domain/types';
import type { Board, BoardChange } from '../../ui/api';

export type View = 'person' | 'calling';
export type LeaderGroup = 'calling' | 'recording';

export interface CardData {
  /** stable for one person (or calling) in one stage */
  id: string;
  view: View;
  stage: Stage;
  /** the person's id by person, the calling's id by calling */
  entityId: string;
  title: string;
  subtitle: string | null;
  changes: BoardChange[];
}

/** Which person or calling the card panel is showing. */
export interface PanelTarget {
  view: View;
  entityId: string;
}

export const STAGE_OPTIONS: { stage: Stage; label: string }[] = [
  { stage: 'pray', label: 'Pray to confirm' },
  { stage: 'schedule', label: 'Schedule appointment' },
  { stage: 'hold', label: 'Response · Hold' },
  { stage: 'ready', label: 'Response · Ready to announce' },
  { stage: 'record', label: 'Ready to record' },
  { stage: 'set_apart', label: 'Ready to set apart' },
  { stage: 'complete', label: 'Complete' },
];

/** Short names for the phone's drop targets. */
export const DOCK_TARGETS: { stage: Stage; label: string }[] = [
  { stage: 'pray', label: 'Pray' },
  { stage: 'schedule', label: 'Schedule' },
  { stage: 'ready', label: 'Announce' },
  { stage: 'hold', label: 'Hold' },
  { stage: 'record', label: 'Record' },
  { stage: 'set_apart', label: 'Set apart' },
  { stage: 'complete', label: 'Complete' },
];

export const onBoard = (c: BoardChange) => c.status === 'active' || c.status === 'done';
const callsFirst = (a: BoardChange, b: BoardChange) => (a.kind === b.kind ? 0 : a.kind === 'call' ? -1 : 1);

export function entityChanges(board: Board, target: PanelTarget): BoardChange[] {
  return board.changes.filter((c) => onBoard(c) && (target.view === 'person' ? c.personId : c.callingId) === target.entityId).sort(callsFirst);
}

/** One card per person (or calling) per stage, in the order the oldest change arrived. */
export function buildCards(changes: BoardChange[], view: View): CardData[] {
  const cards = new Map<string, CardData>();
  for (const c of changes) {
    if (!onBoard(c)) continue;
    const entityId = view === 'person' ? c.personId : c.callingId;
    const id = `${view}:${c.stage}:${entityId}`;
    let card = cards.get(id);
    if (!card) {
      card = { id, view, stage: c.stage, entityId, title: view === 'person' ? c.personName : c.callingTitle, subtitle: view === 'person' ? null : c.organization, changes: [] };
      cards.set(id, card);
    }
    card.changes.push(c);
  }
  for (const card of cards.values()) card.changes.sort(callsFirst);
  return [...cards.values()];
}

/** Other stages where the people (or the calling) on this card also have work in progress. */
export function alsoIn(card: CardData, all: BoardChange[]): Stage[] {
  const people = new Set(card.changes.map((c) => c.personId));
  const stages = new Set<Stage>();
  for (const c of all) {
    if (c.status !== 'active' || c.stage === card.stage) continue;
    if (people.has(c.personId) || (card.view === 'calling' && c.callingId === card.entityId)) stages.add(c.stage);
  }
  return [...stages];
}

/** The group a stage needs someone from, if any. */
export const needsGroup = (stage: Stage): LeaderGroup | undefined => COLUMNS.find((col) => col.stages.includes(stage))?.needs;

export type StageLeaderField = 'scheduleLeader' | 'recordLeader' | 'setApartLeader';
export const LEADER_FIELD: Partial<Record<Stage, { field: StageLeaderField; patch: 'scheduleLeaderId' | 'recordLeaderId' | 'setApartLeaderId'; label: string }>> = {
  schedule: { field: 'scheduleLeader', patch: 'scheduleLeaderId', label: 'Who will meet with them' },
  record: { field: 'recordLeader', patch: 'recordLeaderId', label: 'Who will record it' },
  set_apart: { field: 'setApartLeader', patch: 'setApartLeaderId', label: 'Who will set them apart' },
};
export const stageLeader = (c: BoardChange) => {
  const f = LEADER_FIELD[c.stage];
  return f ? c[f.field] : null;
};

/** What the next-step button on a card does. */
export type NextStep = { kind: 'response' } | { kind: 'advance'; label: string } | null;
export function nextStep(card: CardData): NextStep {
  if (card.stage === 'schedule') return { kind: 'response' };
  if (card.stage === 'hold' && card.changes.some((c) => c.kind === 'call' && c.response === 'thinking')) return { kind: 'response' };
  const names = [...new Set(card.changes.map((c) => c.nextStageName).filter((n): n is string => !!n))];
  return names.length ? { kind: 'advance', label: names.join(' / ') } : null;
}

export const stageName = (s: Stage) => STAGE_NAMES[s];

const DAY_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const SHORT_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
/** "Sun, Dec 6" from a stored day (YYYY-MM-DD). */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : DAY_FMT.format(d);
}
/** "Nov 29" from a timestamp. The API sends timestamps as text. */
export function shortDate(at: Date | string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : SHORT_FMT.format(d);
}
/** "1 week", "3 days", "today": how long something has been waiting. */
export function ageLabel(at: Date | string, today: string): string {
  const days = Math.max(0, Math.floor((new Date(`${today}T23:59:59Z`).getTime() - new Date(at).getTime()) / 86_400_000));
  if (days === 0) return 'today';
  if (days < 7) return `${days} day${days === 1 ? '' : 's'}`;
  const weeks = Math.floor(days / 7);
  return `${weeks} week${weeks === 1 ? '' : 's'}`;
}
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
