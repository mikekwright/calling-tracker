// Loads the invented sample ward and plays a few changes forward so every
// stage has something in it. For local use and tests only.
import sample from '../../data/sample-ward.json';
import type { Db } from '@/db/adapter';
import { applyImport } from './transfer';
import { moveChanges, propose, recordResponse, releaseOnly, selectProposal } from './workflow';
import type { Ctx } from './types';

const DAY = 24 * 60 * 60 * 1000;

export async function isEmpty(db: Db) {
  return Number((await db.query<{ n: number }>('select count(*)::int as n from people'))[0].n) === 0;
}

export async function seed(db: Db, now = new Date()) {
  const at = (daysAgo: number): Ctx => ({ db, actor: 'Sample data', now: new Date(now.getTime() - daysAgo * DAY) });
  await applyImport(at(30), sample);

  const assignment = async (person: string, calling: string) => (await db.query<{ id: string }>('select id from assignments where person_id = $1 and calling_id = $2 and ended_on is null', [person, calling]))[0].id;
  const call = async (daysAgo: number, person: string, calling: string, release: string[] = []) => {
    const releaseAssignmentIds = await Promise.all(release.map((c) => assignment(person, c)));
    const p = await propose(at(daysAgo), { personId: person, callingId: calling, releaseAssignmentIds });
    const s = await selectProposal(at(daysAgo), p.id);
    // Only this person's changes; a current holder's release stays where it starts.
    const own = await db.query<{ id: string }>(`select id from changes where group_id = $1 and person_id = $2`, [s.groupId, person]);
    return own.map((r) => r.id);
  };
  const to = (daysAgo: number, changeIds: string[], stage: Parameters<typeof moveChanges>[1]['stage'], leaderId?: string, extra: object = {}) => moveChanges(at(daysAgo), { changeIds, stage, leaderId, ...extra });

  // A decline in the history of an open calling.
  const megan1 = await call(16, 'megan-cho', 'primary-teacher');
  await to(14, megan1, 'schedule', 'brother-reed');
  await recordResponse(at(8), { changeIds: megan1, outcome: 'declined', reason: 'Works most Sundays until spring' });

  // Complete: a call with a release, finished two days ago.
  const ben = await call(20, 'ben-atwood', 'ward-clerk', ['assistant-ward-clerk']);
  await to(18, ben, 'schedule', 'bishop-hall');
  await recordResponse(at(15), { changeIds: ben, outcome: 'accepted' });
  await to(9, ben, 'record', 'clerk-lee');
  const benCall = (await db.query<{ id: string }>(`select id from changes where person_id = 'ben-atwood' and kind = 'call'`))[0].id;
  const benRelease = ben.filter((id) => id !== benCall);
  await to(6, [benCall], 'set_apart', 'bishop-hall');
  await to(6, benRelease, 'complete');
  await to(2, [benCall], 'complete');

  // Complete: a release on its own, five days ago. Its calling now needs someone.
  const dana = (await releaseOnly(at(19), { personId: 'dana-price', assignmentIds: [await assignment('dana-price', 'nursery-leader')] })).changeIds;
  await to(17, dana, 'schedule', 'brother-stone');
  await recordResponse(at(13), { changeIds: dana, outcome: 'accepted' });
  await to(9, dana, 'record', 'sister-vance');
  await to(5, dana, 'complete');

  // Ready to set apart.
  const luis = await call(15, 'luis-ortega', 'ward-mission-leader');
  await to(13, luis, 'schedule', 'bishop-hall');
  await recordResponse(at(10), { changeIds: luis, outcome: 'accepted' });
  await to(7, luis, 'record', 'clerk-lee');
  await to(3, luis, 'set_apart', 'bishop-hall');

  // Ready to record: a call and a release together.
  const jacob = await call(14, 'jacob-whitlock', 'deacons-adviser', ['building-representative']);
  await to(12, jacob, 'schedule', 'brother-stone');
  await recordResponse(at(9), { changeIds: jacob, outcome: 'accepted' });
  await to(5, jacob, 'record', 'clerk-lee');

  // Response: accepted and ready to announce.
  const megan2 = await call(9, 'megan-cho', 'assistant-ward-clerk');
  await to(7, megan2, 'schedule', 'bishop-hall');
  await recordResponse(at(2), { changeIds: megan2, outcome: 'accepted' });

  // On hold in Schedule appointment: still thinking about the call, while the release has been split off and is ready to announce.
  const emily = await call(12, 'emily-carter', 'yw-advisor', ['choir-director']);
  await to(10, emily, 'schedule', 'brother-reed');
  const emilyCall = (await db.query<{ id: string }>(`select id from changes where person_id = 'emily-carter' and kind = 'call'`))[0].id;
  await recordResponse(at(5), { changeIds: [emilyCall], outcome: 'thinking', note: 'Asked for a week to think it over' });
  await to(1, emily.filter((id) => id !== emilyCall), 'ready');

  // On hold in Ready to announce: a release waiting until a replacement is ready.
  const rachel = (await releaseOnly(at(8), { personId: 'rachel-pratt', assignmentIds: [await assignment('rachel-pratt', 'primary-teacher')] })).changeIds;
  await to(6, rachel, 'schedule', 'brother-stone');
  await recordResponse(at(4), { changeIds: rachel, outcome: 'hold', note: 'Hold until a new teacher is ready' });

  // Schedule appointment: two calls and a release for one person, and another person.
  const david = [...(await call(10, 'david-nakamura', 'eq-secretary', ['ward-missionary'])), ...(await call(10, 'david-nakamura', 'temple-consultant'))];
  await to(4, david, 'schedule', 'bishop-hall', { appointmentAt: 'Wed 7:00 pm' });
  const mark = await call(6, 'mark-olsen', 'ss-president', ['ss-first-counselor']);
  await to(3, mark, 'schedule', 'brother-reed');

  // Pray to confirm: a call that replaces the current holder, with two releases of her own.
  await call(7, 'sarah-jensen', 'primary-president', ['rs-teacher', 'activities-committee']);

  // Candidates still being considered.
  await propose(at(3), { personId: 'ana-lopez', callingId: 'primary-teacher' });
  await propose(at(3), { personId: 'hannah-reyes', callingId: 'primary-teacher' });
  await propose(at(2), { personId: 'grace-molina', callingId: 'ward-organist' });
  await propose(at(2), { personId: 'owen-tate', callingId: 'ss-teacher' });
}
