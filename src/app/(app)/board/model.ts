// The board's shape: one card per change, a call lane above a release lane, and small wording helpers.
// A card is never stored: it is one change (one person and one calling, called or released) in its stage.
import { STAGE_NAMES } from '@/domain/stages';
import type { Stage } from '@/domain/types';
import type { Board, BoardChange } from '../../ui/api';

export type Lane = 'call' | 'release';
export type LeaderGroup = 'calling' | 'recording';

export const LANES: { id: Lane; name: string }[] = [
  { id: 'call', name: 'Calls' },
  { id: 'release', name: 'Releases' },
];

/** The in-progress columns, in order. Complete has its own section on the right. */
export const IN_PROGRESS: { stage: Stage; name: string }[] = [
  { stage: 'pray', name: 'Pray to confirm' },
  { stage: 'schedule', name: 'Schedule appointment' },
  { stage: 'ready', name: 'Ready to announce' },
  { stage: 'record', name: 'Ready to record' },
  { stage: 'set_apart', name: 'Ready to set apart' },
];

/** Releases are not set apart, so their lane has no set-apart cell. */
export const laneHas = (lane: Lane, stage: Stage) => !(lane === 'release' && stage === 'set_apart');

/** Which in-progress lanes are open: both, or only the named one. Never both closed: closing one opens the other. */
export type LaneView = 'both' | Lane;
export const LANE_VIEWS = ['both', 'call', 'release'] as const;

/**
 * Clicking a lane's label closes it (Calls folds up to the top, Releases down to the bottom) and
 * gives the other lane the full height; clicking a closed lane's label brings back the even split.
 */
export function nextLaneView(view: LaneView, clicked: Lane): LaneView {
  const other: Lane = clicked === 'call' ? 'release' : 'call';
  if (view === 'both') return other;
  // One lane is open: clicking it closes it and opens the other; clicking the closed one splits evenly.
  return view === clicked ? other : 'both';
}

/** Stages a change can be moved to from the card panel, within its own lane. */
export const stageOptions = (lane: Lane) => [...IN_PROGRESS, { stage: 'complete' as Stage, name: 'Complete' }].filter((o) => laneHas(lane, o.stage));

export const onBoard = (c: BoardChange) => c.status === 'active' || c.status === 'done';
export const cardsIn = (changes: BoardChange[], lane: Lane, stage: Stage) => changes.filter((c) => onBoard(c) && c.kind === lane && c.stage === stage);

/** "Primary President" in the call lane, "Release: Primary President" in the release lane. */
export const cardTitle = (c: BoardChange) => (c.kind === 'call' ? c.callingTitle : `Release: ${c.callingTitle}`);
/** For screen readers and toasts: "Sarah Jensen's call as Primary President". */
export const describe = (c: BoardChange) => `${c.personName}'s ${c.kind === 'call' ? 'call as' : 'release as'} ${c.callingTitle}`;

// ---------- organization colours ----------

/**
 * The header band of a card is coloured by the calling's organization, like the property groups
 * of a board game. Organizations take colours in their directory order from a fixed palette; with
 * more organizations than colours, they repeat. Every colour keeps white text above 4.5:1 contrast.
 * Red means "on hold" on this board, so the palette has no red, pink, magenta or orange, and
 * neighbouring colours are far apart in hue so organizations next to each other read differently.
 */
export const ORG_PALETTE = [
  '#1d4ed8', // blue
  '#067647', // green
  '#7a2e9e', // purple
  '#625f00', // gold
  '#0e7490', // teal
  '#475467', // slate
] as const;

export function orgColours(board: Pick<Board, 'organizations'> | null): Map<string, string> {
  const map = new Map<string, string>();
  (board?.organizations ?? []).forEach((o, i) => map.set(o.name, ORG_PALETTE[i % ORG_PALETTE.length]));
  return map;
}
export const orgColour = (colours: Map<string, string>, organization: string) => colours.get(organization) ?? ORG_PALETTE[ORG_PALETTE.length - 1];

// ---------- who is responsible ----------

export type StageLeaderField = 'scheduleLeader' | 'recordLeader' | 'setApartLeader';
export const LEADER_FIELD: Partial<Record<Stage, { field: StageLeaderField; patch: 'scheduleLeaderId' | 'recordLeaderId' | 'setApartLeaderId'; label: string; group: LeaderGroup }>> = {
  schedule: { field: 'scheduleLeader', patch: 'scheduleLeaderId', label: 'Who will meet with them', group: 'calling' },
  record: { field: 'recordLeader', patch: 'recordLeaderId', label: 'Who will record it', group: 'recording' },
  set_apart: { field: 'setApartLeader', patch: 'setApartLeaderId', label: 'Who will set them apart', group: 'calling' },
};
/** The group a stage needs someone from, if any. */
export const needsGroup = (stage: Stage): LeaderGroup | undefined => LEADER_FIELD[stage]?.group;
export const stageLeader = (c: BoardChange) => {
  const f = LEADER_FIELD[c.stage];
  return f ? c[f.field] : null;
};
/** Whether this stage has someone responsible at all (Pray and Ready to announce do not). */
export const stageHasLeader = (stage: Stage) => !!LEADER_FIELD[stage];

// ---------- the next step ----------

export type NextStep = { kind: 'response'; label: string } | { kind: 'advance'; label: string } | null;
const STEP_LABELS: Partial<Record<Stage, string>> = {
  schedule: 'Schedule appointment',
  ready: 'Ready to announce',
  record: 'Ready to record',
  set_apart: 'Ready to set apart',
  complete: 'Complete',
};

/** What the button at the bottom right of a card does. Nothing for a change on hold or complete. */
export function nextStep(c: BoardChange): NextStep {
  if (c.onHold || c.status !== 'active' || c.stage === 'complete') return null;
  if (c.stage === 'schedule') return { kind: 'response', label: 'Record response' };
  return c.nextStage ? { kind: 'advance', label: STEP_LABELS[c.nextStage] ?? STAGE_NAMES[c.nextStage] } : null;
}

export const stageName = (s: Stage) => STAGE_NAMES[s];

// ---------- dates ----------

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

/** The appointment or announce date shown under the assignee, when there is one. */
export function cardWhen(c: BoardChange): string | null {
  if (c.stage === 'schedule' && c.appointmentAt) return c.appointmentAt;
  if ((c.stage === 'ready' || c.stage === 'record') && c.announceOn) return `Announce ${dayLabel(c.announceOn)}`;
  return null;
}
