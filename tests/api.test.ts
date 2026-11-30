import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { handle } from '@/server/api';
import { freshDb, tinyWard } from './helpers';

let db: Db;
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await handle(
    new Request(`http://localhost/api/${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }),
    path.split('?')[0].split('/'),
    db,
  );
  return { status: res.status, data: (await res.json()) as any };
};

describe('JSON API in dev mode', () => {
  beforeAll(async () => {
    process.env.AUTH_MODE = 'dev';
    db = await freshDb();
    await tinyWard(db);
  });

  it('drives a call from proposal to complete', async () => {
    expect((await call('GET', 'session')).data.user.role).toBe('admin');
    const proposal = await call('POST', 'proposals', { personId: 'dot', callingId: 'organist' });
    expect(proposal.status).toBe(200);
    const selected = await call('POST', `proposals/${proposal.data.id}/select`);
    const changeIds = selected.data.changeIds;
    expect((await call('POST', 'changes/advance', { changeIds, leaderId: 'bishop' })).status).toBe(200);
    expect((await call('POST', 'changes/response', { changeIds, outcome: 'accepted', announceOn: '2026-12-06' })).status).toBe(200);
    expect((await call('POST', 'changes/advance', { changeIds, leaderId: 'clerk' })).status).toBe(200);
    expect((await call('POST', 'changes/advance', { changeIds, leaderId: 'bishop' })).status).toBe(200);
    expect((await call('POST', 'changes/advance', { changeIds })).status).toBe(200);
    const board = (await call('GET', 'board')).data;
    expect(board.changes.find((c: any) => c.id === changeIds[0])).toMatchObject({ stage: 'complete', status: 'done', daysLeft: 7 });
    expect((await call('GET', 'archive?q=dot')).data).toHaveLength(1);
    expect((await call('GET', `history?changeIds=${changeIds[0]}`)).data.length).toBeGreaterThan(3);
  });

  it('returns a refusal with its code and a message for a person', async () => {
    const proposal = await call('POST', 'proposals', { personId: 'eve', callingId: 'teacher' });
    const selected = await call('POST', `proposals/${proposal.data.id}/select`);
    const refused = await call('POST', 'changes/move', { changeIds: selected.data.changeIds, stage: 'schedule' });
    expect(refused.status).toBe(422);
    expect(refused.data.error).toEqual({ code: 'NEEDS_ASSIGNEE', message: 'Choose who will meet with Eve Elm before moving to Schedule appointment.' });
  });

  it('rejects malformed requests, unknown paths and other sites', async () => {
    expect((await call('POST', 'changes/move', { changeIds: [], stage: 'nowhere' })).status).toBe(400);
    expect((await call('GET', 'nothing/here')).status).toBe(404);
    expect((await call('DELETE', 'board')).status).toBe(405);
    expect((await call('POST', 'people', { name: 'Zed' }, { origin: 'https://elsewhere.example' })).status).toBe(403);
  });

  it('adds, removes and brings back a calling', async () => {
    const added = await call('POST', 'callings/new', { organizationName: 'Sunday School', title: 'Course Teacher', multiple: true });
    expect(added.status).toBe(200);
    expect((await call('GET', 'board')).data.openings.some((o: any) => o.callingId === added.data.id)).toBe(true);
    expect((await call('POST', `callings/${added.data.id}/remove`)).status).toBe(200);
    expect((await call('GET', 'board')).data.callings.some((c: any) => c.id === added.data.id)).toBe(false);
    expect((await call('POST', `callings/${added.data.id}/restore`)).status).toBe(200);
    const refused = await call('POST', 'callings/president/remove');
    expect(refused.status).toBe(422);
    expect(refused.data.error.code).toBe('IN_USE');
  });

  it('imports with a preview first', async () => {
    const file = { format: 'calling-tracker/v1', people: [{ key: 'fay', name: 'Fay Fenn' }] };
    const preview = await call('POST', 'import?dryRun=1', file);
    expect(preview.data.counts.people.add).toBe(1);
    expect((await call('GET', 'directory')).data.people.some((p: any) => p.id === 'fay')).toBe(false);
    await call('POST', 'import', file);
    expect((await call('GET', 'directory')).data.people.some((p: any) => p.id === 'fay')).toBe(true);
    expect((await call('GET', 'export')).data.format).toBe('calling-tracker/v1');
  });
});

describe('JSON API with sign-in required', () => {
  it('refuses everything without a session', async () => {
    process.env.AUTH_MODE = 'passkey';
    try {
      for (const [method, path] of [['GET', 'board'], ['GET', 'directory'], ['GET', 'export'], ['POST', 'people']] as const) {
        const res = await call(method, path, method === 'POST' ? { name: 'x' } : undefined);
        expect(res.status, `${method} ${path}`).toBe(401);
      }
    } finally {
      process.env.AUTH_MODE = 'dev';
    }
  });
});
