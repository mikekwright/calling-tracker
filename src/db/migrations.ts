import type { Db } from './adapter';

// Migrations are kept in code (not .sql files) so they travel with every build
// target without any file-system lookups. Add new entries at the end; never edit
// one that has shipped.
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: '001_initial',
    sql: `
create table users (
  id text primary key,
  name text not null,
  role text not null check (role in ('admin', 'editor', 'viewer')),
  created_at timestamptz not null default now()
);
create table credentials (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  public_key text not null,
  counter integer not null default 0,
  transports text not null default '',
  created_at timestamptz not null default now()
);
create table sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table invites (
  code text primary key,
  name text not null,
  role text not null check (role in ('admin', 'editor', 'viewer')),
  created_by text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create table auth_challenges (
  id text primary key,
  challenge text not null,
  kind text not null,
  data text not null default '',
  expires_at timestamptz not null
);

create table organizations (
  id text primary key,
  name text not null unique,
  sort integer not null default 0
);
create table callings (
  id text primary key,
  organization_id text not null references organizations(id),
  title text not null,
  -- true when several people serve in it at once (teachers, ward missionaries)
  multiple boolean not null default false,
  active boolean not null default true
);
create table people (
  id text primary key,
  name text not null,
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- People who can be made responsible for a step. Two groups: those who extend
-- calls and set apart ('calling'), and those who record ('recording').
create table leaders (
  id text primary key,
  name text not null,
  grp text not null check (grp in ('calling', 'recording')),
  active boolean not null default true
);
-- Who serves where. A row with no ended_on is a current calling.
create table assignments (
  id text primary key,
  person_id text not null references people(id),
  calling_id text not null references callings(id),
  started_on text,
  ended_on text
);
create index assignments_current on assignments (calling_id) where ended_on is null;

-- A calling that needs someone. 'vacant' means deliberately left empty for now.
create table openings (
  id text primary key,
  calling_id text not null references callings(id),
  status text not null check (status in ('open', 'in_progress', 'filled', 'vacant')),
  source text not null default 'manual' check (source in ('manual', 'release')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table proposals (
  id text primary key,
  opening_id text not null references openings(id) on delete cascade,
  person_id text not null references people(id),
  status text not null check (status in ('proposed', 'selected', 'declined', 'withdrawn')),
  -- JSON array of assignment ids to release if this person is selected
  release_assignment_ids text not null default '[]',
  decline_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (opening_id, person_id)
);

-- One call or one release. Each carries its own stage; a card on the board is
-- the set of changes for a person (or a calling) that share a stage.
create table changes (
  id text primary key,
  kind text not null check (kind in ('call', 'release')),
  person_id text not null references people(id),
  calling_id text not null references callings(id),
  assignment_id text references assignments(id),
  opening_id text references openings(id),
  proposal_id text references proposals(id),
  -- changes created by the same decision share a group
  group_id text not null,
  stage text not null check (stage in ('pray', 'schedule', 'hold', 'ready', 'record', 'set_apart', 'complete')),
  status text not null default 'active' check (status in ('active', 'declined', 'cancelled', 'done')),
  response text check (response in ('accepted', 'thinking')),
  hold_note text not null default '',
  schedule_leader_id text references leaders(id),
  record_leader_id text references leaders(id),
  set_apart_leader_id text references leaders(id),
  appointment_at text not null default '',
  announce_on text not null default '',
  note text not null default '',
  stage_since timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index changes_active on changes (status, stage);

create table person_notes (
  id text primary key,
  person_id text not null references people(id),
  calling_id text references callings(id),
  kind text not null check (kind in ('declined', 'note')),
  body text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
-- History. The newest id doubles as the board's version for change detection.
create table events (
  id serial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  summary text not null,
  change_id text,
  person_id text,
  calling_id text,
  opening_id text
);
`,
  },
  {
    // Hosts such as Supabase put an auto-generated REST API (the "Data API") in
    // front of the database and, by default, give its roles access to every new
    // table in the schema. The app never uses that API, so its tables are closed
    // to it: row level security with no policies (the owner, which is the role
    // the app connects as, is not subject to it), and no privileges for the Data
    // API roles where they exist. On plain Postgres and in the in-process
    // database those roles do not exist and only the first part does anything.
    //
    // A table added by a later migration must be added to a block like this one
    // in that migration; tests/db-hardening.test.ts fails if one is missed.
    id: '002_close_tables_to_data_api',
    sql: `
do $lockdown$
declare
  tables text[] := array[
    'schema_migrations', 'users', 'credentials', 'sessions', 'invites', 'auth_challenges',
    'organizations', 'callings', 'people', 'leaders', 'assignments', 'openings',
    'proposals', 'changes', 'person_notes', 'events'
  ];
  tbl text;
  rol text;
begin
  foreach tbl in array tables loop
    execute format('alter table %I.%I enable row level security', current_schema(), tbl);
  end loop;
  foreach rol in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = rol) then
      foreach tbl in array tables loop
        execute format('revoke all on table %I.%I from %I', current_schema(), tbl, rol);
      end loop;
      execute format('revoke all on sequence %I.events_id_seq from %I', current_schema(), rol);
      -- and for tables this role creates in this schema from now on
      execute format('alter default privileges in schema %I revoke all on tables from %I', current_schema(), rol);
      execute format('alter default privileges in schema %I revoke all on sequences from %I', current_schema(), rol);
    end if;
  end loop;
end
$lockdown$;
`,
  },
  {
    // On hold stops being a stage. A change keeps its stage and is, separately, on
    // hold with a note. Calls still thinking it over go back to Schedule
    // appointment; accepted-but-hold calls and releases go to Ready to announce.
    // Only active changes are put on hold; the note is kept either way.
    id: '003_on_hold_state',
    sql: `
alter table changes add column on_hold boolean not null default false;
update changes
   set stage = case when kind = 'call' and response = 'thinking' then 'schedule' else 'ready' end,
       on_hold = (status = 'active')
 where stage = 'hold';
alter table changes drop constraint if exists changes_stage_check;
alter table changes add constraint changes_stage_check check (stage in ('pray', 'schedule', 'ready', 'record', 'set_apart', 'complete'));
`,
  },
  {
    // A person can be hidden from "Members in need" (people without a calling) until
    // someone shows them again. Both need a note; the note of the latest hide is kept
    // here, and every hide and show is in the history with its note.
    id: '004_people_hidden_from_need',
    sql: `
alter table people add column hidden_from_need boolean not null default false;
alter table people add column hidden_note text not null default '';
`,
  },
];

/**
 * Splits a migration into statements at each semicolon that ends a line, so both
 * backends accept them through the same call. Semicolons inside a dollar-quoted
 * body (`do $$ … $$`, `$name$ … $name$`) do not split.
 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  const token = /\$(?:[A-Za-z_]\w*)?\$|;\s*\n/g;
  let start = 0;
  let quote: string | null = null;
  for (let m = token.exec(sql); m; m = token.exec(sql)) {
    if (m[0][0] === '$') {
      if (quote === null) quote = m[0];
      else if (quote === m[0]) quote = null;
    } else if (quote === null) {
      out.push(sql.slice(start, m.index));
      start = token.lastIndex;
    }
  }
  out.push(sql.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

// Any constant will do; it only has to be the same in every copy of the app.
const MIGRATION_LOCK = 2718281828;

async function pending(db: Db) {
  const done = new Set((await db.query<{ id: string }>('select id from schema_migrations')).map((r) => r.id));
  return MIGRATIONS.filter((m) => !done.has(m.id));
}

/**
 * Applies migrations that have not run yet and returns the ids this call applied.
 *
 * Several copies of the app can start at the same moment (serverless hosts do
 * this). Each migration runs in a transaction that first takes an advisory lock,
 * so the copies queue up, and each looks again at what is left once it holds the
 * lock. The lock is transaction-level: it is released at commit or rollback and
 * needs no session state, so it works through a transaction-mode pooler.
 */
export async function migrate(db: Db): Promise<string[]> {
  // The usual start: everything is applied already. No lock, no writes.
  const [{ present }] = await db.query<{ present: boolean }>("select to_regclass('schema_migrations') is not null as present");
  if (present && (await pending(db)).length === 0) return [];

  const applied: string[] = [];
  for (;;) {
    const id = await db.tx(async (t) => {
      await t.query(`select pg_advisory_xact_lock(${MIGRATION_LOCK})`);
      await t.query('create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())');
      const next = (await pending(t))[0];
      if (!next) return null;
      for (const stmt of splitStatements(next.sql)) await t.query(stmt);
      await t.query('insert into schema_migrations (id) values ($1)', [next.id]);
      return next.id;
    });
    if (id === null) break;
    applied.push(id);
  }
  return applied;
}
