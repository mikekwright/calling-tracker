import type { Db } from '@/db/adapter';

/** Everything a rule needs: the database, who is acting, and what time it is. */
export interface Ctx {
  db: Db;
  actor: string;
  now: Date;
}

export const STAGES = ['pray', 'schedule', 'ready', 'record', 'set_apart', 'complete'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_NAMES: Record<Stage, string> = {
  pray: 'Pray to confirm',
  schedule: 'Schedule appointment',
  ready: 'Ready to announce',
  record: 'Ready to record',
  set_apart: 'Ready to set apart',
  complete: 'Complete',
};

export const STAGE_RANK: Record<Stage, number> = { pray: 0, schedule: 1, ready: 2, record: 3, set_apart: 4, complete: 5 };

/** Completed changes stay on the board this many days, then only in the archive. */
export const COMPLETE_DAYS = 7;

export type Kind = 'call' | 'release';
export type Seat = 'open' | 'filled' | 'shared';
export type LeaderGroup = 'calling' | 'recording';

export interface ChangeRow {
  id: string;
  kind: Kind;
  person_id: string;
  calling_id: string;
  assignment_id: string | null;
  opening_id: string | null;
  proposal_id: string | null;
  group_id: string;
  stage: Stage;
  status: 'active' | 'declined' | 'cancelled' | 'done';
  response: 'accepted' | 'thinking' | null;
  /** On hold is not a stage: the change keeps its stage and cannot be changed until taken off hold. */
  on_hold: boolean;
  /** Why it is on hold. Empty when it is not. */
  hold_note: string;
  schedule_leader_id: string | null;
  record_leader_id: string | null;
  set_apart_leader_id: string | null;
  appointment_at: string;
  announce_on: string;
  note: string;
  stage_since: Date;
  completed_at: Date | null;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const newId = () => crypto.randomUUID();
