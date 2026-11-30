// The JSON API. Thin by design: each route checks who is asking, reads the
// request, and calls one rule or one query. All behaviour lives in src/domain.
import { z } from 'zod';
import type { Db } from '@/db/adapter';
import { getDb } from '@/db';
import { getArchive, getBoard, getDirectory, getHistory, getPersonRecord, getVersion } from '@/domain/board';
import { addCalling, addLeader, addOrganization, addPerson, addPersonNote, createCalling, endAssignment, hidePerson, removeCalling, restoreCalling, setAssignment, unhidePerson, updateCalling, updateLeader, updatePerson } from '@/domain/directory';
import { RuleError } from '@/domain/errors';
import { applyImport, exportWard, previewImport } from '@/domain/transfer';
import { STAGES, type Ctx } from '@/domain/types';
import { advance, cancelChange, leaveVacant, moveChanges, openCalling, propose, putOnHold, recordResponse, releaseOnly, restoreOpening, selectProposal, takeOffHold, updateChange, withdrawProposal } from '@/domain/workflow';
import { allows, authMode, authenticate, type Role, type User } from './auth';
import { authRoutes } from './passkeys';

export interface Call {
  req: Request;
  url: URL;
  params: Record<string, string>;
  db: Db;
  ctx: Ctx;
  user: User;
  body: <T extends z.ZodType>(schema: T) => Promise<z.infer<T>>;
}
type Handler = (c: Call) => Promise<unknown>;
/** role 'public' routes run before sign-in (the sign-in endpoints themselves). */
export type Route = [method: string, pattern: string, role: Role | 'public', handler: Handler];

const id = z.string().min(1).max(200);
const ids = z.array(id).min(1).max(200);
const text = (max = 2000) => z.string().max(max);
const day = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const stage = z.enum(STAGES);
const nullableId = id.nullable().optional();

const routes: Route[] = [
  // For uptime checks and the hosted keep-alive. Says nothing about the data.
  ['GET', 'health', 'public', async (c) => ({ ok: (await c.db.query('select 1 as ok')).length === 1 })],
  ['GET', 'session', 'viewer', async (c) => ({ user: c.user, authMode: authMode() })],
  ['GET', 'version', 'viewer', async (c) => ({ version: await getVersion(c.ctx) })],
  ['GET', 'board', 'viewer', (c) => getBoard(c.ctx)],
  ['GET', 'directory', 'viewer', (c) => getDirectory(c.ctx)],
  ['GET', 'archive', 'viewer', (c) => getArchive(c.ctx, { q: c.url.searchParams.get('q') ?? undefined, kind: (c.url.searchParams.get('kind') as 'call' | 'release' | null) ?? undefined })],
  ['GET', 'people/:id', 'viewer', (c) => getPersonRecord(c.ctx, c.params.id)],
  [
    'GET',
    'history',
    'viewer',
    (c) =>
      getHistory(c.ctx, {
        changeIds: c.url.searchParams.get('changeIds')?.split(',').filter(Boolean),
        personId: c.url.searchParams.get('personId') ?? undefined,
        callingId: c.url.searchParams.get('callingId') ?? undefined,
      }),
  ],

  ['POST', 'proposals', 'editor', async (c) => propose(c.ctx, await c.body(z.object({ personId: id, callingId: id, releaseAssignmentIds: z.array(id).max(50).optional() })))],
  ['POST', 'proposals/:id/select', 'editor', (c) => selectProposal(c.ctx, c.params.id)],
  ['DELETE', 'proposals/:id', 'editor', (c) => withdrawProposal(c.ctx, c.params.id)],
  ['POST', 'openings', 'editor', async (c) => openCalling(c.ctx, await c.body(z.object({ callingId: id, note: text().optional() })))],
  ['POST', 'openings/:id/vacant', 'editor', (c) => leaveVacant(c.ctx, c.params.id)],
  ['POST', 'openings/:id/restore', 'editor', (c) => restoreOpening(c.ctx, c.params.id)],
  ['POST', 'releases', 'editor', async (c) => releaseOnly(c.ctx, await c.body(z.object({ personId: id, assignmentIds: ids })))],

  ['POST', 'changes/move', 'editor', async (c) => moveChanges(c.ctx, await c.body(z.object({ changeIds: ids, stage, leaderId: nullableId, appointmentAt: text(100).optional(), announceOn: day.optional() })))],
  ['POST', 'changes/advance', 'editor', async (c) => advance(c.ctx, await c.body(z.object({ changeIds: ids, leaderId: nullableId, appointmentAt: text(100).optional(), announceOn: day.optional() })))],
  [
    'POST',
    'changes/response',
    'editor',
    async (c) =>
      recordResponse(
        c.ctx,
        await c.body(z.object({ changeIds: ids, outcome: z.enum(['accepted', 'hold', 'thinking', 'declined']), note: text().optional(), announceOn: day.optional(), reason: text().optional(), cancelChangeIds: z.array(id).max(50).optional() })),
      ),
  ],
  [
    'PATCH',
    'changes/:id',
    'editor',
    async (c) =>
      updateChange(
        c.ctx,
        c.params.id,
        await c.body(z.object({ scheduleLeaderId: nullableId, recordLeaderId: nullableId, setApartLeaderId: nullableId, appointmentAt: text(100).optional(), announceOn: day.optional(), note: text().optional() })),
      ),
  ],
  ['POST', 'changes/hold', 'editor', async (c) => putOnHold(c.ctx, await c.body(z.object({ changeIds: ids, note: text(300) })))],
  ['POST', 'changes/unhold', 'editor', async (c) => takeOffHold(c.ctx, await c.body(z.object({ changeIds: ids, note: text(300) })))],
  ['POST', 'changes/:id/cancel', 'editor', (c) => cancelChange(c.ctx, c.params.id)],

  ['POST', 'organizations', 'admin', async (c) => addOrganization(c.ctx, await c.body(z.object({ name: text(200) })))],
  ['POST', 'callings', 'admin', async (c) => addCalling(c.ctx, await c.body(z.object({ organizationId: id, title: text(200), multiple: z.boolean().optional() })))],
  // From the screens: a new or existing organization, and straight into Open callings.
  [
    'POST',
    'callings/new',
    'admin',
    async (c) => createCalling(c.ctx, await c.body(z.object({ organizationId: id.optional(), organizationName: text(200).optional(), title: text(200), multiple: z.boolean().optional(), open: z.boolean().optional() }))),
  ],
  ['POST', 'callings/:id/remove', 'admin', (c) => removeCalling(c.ctx, c.params.id)],
  ['POST', 'callings/:id/restore', 'admin', (c) => restoreCalling(c.ctx, c.params.id)],
  ['PATCH', 'callings/:id', 'admin', async (c) => updateCalling(c.ctx, c.params.id, await c.body(z.object({ title: text(200).optional(), multiple: z.boolean().optional(), active: z.boolean().optional(), organizationId: id.optional() })))],
  ['POST', 'people', 'editor', async (c) => addPerson(c.ctx, await c.body(z.object({ name: text(200), notes: text(4000).optional() })))],
  ['PATCH', 'people/:id', 'editor', async (c) => updatePerson(c.ctx, c.params.id, await c.body(z.object({ name: text(200).optional(), notes: text(4000).optional(), active: z.boolean().optional() })))],
  // Hidden from, or shown again in, Members in need; each needs a note saying why.
  ['POST', 'people/:id/hide', 'editor', async (c) => hidePerson(c.ctx, c.params.id, await c.body(z.object({ note: text(1000) })))],
  ['POST', 'people/:id/unhide', 'editor', async (c) => unhidePerson(c.ctx, c.params.id, await c.body(z.object({ note: text(1000) })))],
  ['POST', 'people/:id/notes', 'editor', async (c) => addPersonNote(c.ctx, { personId: c.params.id, ...(await c.body(z.object({ body: text(4000) }))) })],
  ['POST', 'leaders', 'admin', async (c) => addLeader(c.ctx, await c.body(z.object({ name: text(200), group: z.enum(['calling', 'recording']) })))],
  ['PATCH', 'leaders/:id', 'admin', async (c) => updateLeader(c.ctx, c.params.id, await c.body(z.object({ name: text(200).optional(), group: z.enum(['calling', 'recording']).optional(), active: z.boolean().optional() })))],
  ['POST', 'assignments', 'editor', async (c) => setAssignment(c.ctx, await c.body(z.object({ personId: id, callingId: id, startedOn: day.optional() })))],
  ['POST', 'assignments/:id/end', 'editor', async (c) => endAssignment(c.ctx, c.params.id, (await c.body(z.object({ endedOn: day.optional() }))).endedOn || undefined)],

  ['POST', 'import', 'admin', async (c) => (c.url.searchParams.get('dryRun') === '1' ? previewImport(c.ctx, await c.body(z.unknown())) : applyImport(c.ctx, await c.body(z.unknown())))],
  ['GET', 'export', 'admin', (c) => exportWard(c.ctx)],
  ...authRoutes,
];

function match(pattern: string, path: string[]): Record<string, string> | null {
  const parts = pattern.split('/');
  if (parts.length !== path.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(':')) params[parts[i].slice(1)] = decodeURIComponent(path[i]);
    else if (parts[i] !== path[i]) return null;
  }
  return params;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data ?? { ok: true }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** A handler may return this to set response headers (the sign-in routes set the session cookie). */
export class Reply {
  constructor(
    public data: unknown,
    public headers: Record<string, string> = {},
    public status = 200,
  ) {}
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Whether a browser's Origin header names this site.
 *
 * With ORIGIN set, that is the site and nothing else passes, whatever the request's Host or
 * forwarded headers say. Without it, the page must be on the host the browser addressed: the
 * Host header, which a page on another site cannot choose. (The request URL alone is not
 * enough: the development server writes it with "localhost" even when the browser is on
 * 127.0.0.1.) Forwarded headers are never read. A Host that differs from the server's own
 * address only counts when it is this machine (localhost, 127.0.0.1, ::1), so another
 * site's name pointed at this server does not become this site. A hosted copy sets ORIGIN.
 */
function isOwnOrigin(origin: string, req: Request, url: URL): boolean {
  const configured = (process.env.ORIGIN?.trim() || '').replace(/\/+$/, '');
  if (configured) return origin === configured;
  if (origin === url.origin) return true;
  const host = req.headers.get('host')?.trim().toLowerCase();
  if (!host || origin !== `${url.protocol}//${host}`) return false;
  let name: string;
  try {
    name = new URL(origin).hostname;
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.includes(name);
}

export async function handle(req: Request, path: string[], dbOverride?: Db): Promise<Response> {
  try {
    const url = new URL(req.url);
    let found: { route: Route; params: Record<string, string> } | null = null;
    let pathExists = false;
    for (const route of routes) {
      const params = match(route[1], path);
      if (!params) continue;
      pathExists = true;
      if (route[0] === req.method) {
        found = { route, params };
        break;
      }
    }
    if (!found) return pathExists ? fail(405, 'METHOD', 'That action is not available here.') : fail(404, 'NOT_FOUND', 'There is nothing at that address.');
    // State-changing requests must come from this site's own pages.
    if (req.method !== 'GET') {
      const origin = req.headers.get('origin');
      if (origin && !isOwnOrigin(origin, req, url)) return fail(403, 'ORIGIN', 'That request came from another site.');
    }
    const db = dbOverride ?? (await getDb());
    const now = new Date();
    const [, , role, handler] = found.route;
    const user = role === 'public' ? ({ id: '', name: '', role: 'viewer' } as User) : await authenticate(req, db, now);
    if (!user) return fail(401, 'SIGN_IN', 'Sign in to continue.');
    if (role !== 'public' && !allows(user, role)) return fail(403, 'ROLE', role === 'admin' ? 'Only an admin can do that.' : 'Your account can view but not change things.');
    const call: Call = {
      req,
      url,
      params: found.params,
      db,
      user,
      ctx: { db, actor: user.name, now },
      body: async (schema) => {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new RuleError('BAD_REQUEST', 'The request was not valid JSON.', 400);
        }
        const parsed = schema.safeParse(raw);
        if (!parsed.success) throw new RuleError('BAD_REQUEST', `The request was not understood: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, 400);
        return parsed.data;
      },
    };
    const out = await handler(call);
    return out instanceof Reply ? json(out.data, out.status, out.headers) : json(out);
  } catch (err) {
    if (err instanceof RuleError) return fail(err.status, err.code, err.message);
    console.error('[api]', err);
    return fail(500, 'SERVER', 'Something went wrong on the server. Nothing was changed.');
  }
}
