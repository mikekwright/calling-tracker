// Stage names and helpers that are safe to import from browser code (no database).
export { STAGES, STAGE_NAMES, STAGE_RANK, COMPLETE_DAYS } from './types';
import { STAGE_NAMES, type Stage } from './types';

export const nextStageName = (s: Stage) => STAGE_NAMES[s];

/** The board's columns, in order. The Response column holds two stages. */
export const COLUMNS: { id: string; name: string; stages: Stage[]; needs?: 'calling' | 'recording' }[] = [
  { id: 'pray', name: 'Pray to confirm', stages: ['pray'] },
  { id: 'schedule', name: 'Schedule appointment', stages: ['schedule'], needs: 'calling' },
  { id: 'response', name: 'Response', stages: ['ready', 'hold'] },
  { id: 'record', name: 'Ready to record', stages: ['record'], needs: 'recording' },
  { id: 'set_apart', name: 'Ready to set apart', stages: ['set_apart'], needs: 'calling' },
  { id: 'complete', name: 'Complete', stages: ['complete'] },
];
