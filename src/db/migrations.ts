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
];

export async function migrate(db: Db): Promise<string[]> {
  await db.query('create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ id: string }>('select id from schema_migrations')).map((r) => r.id));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.tx(async (t) => {
      // Statements are split so both backends accept them through the same call.
      for (const stmt of m.sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await t.query(stmt);
      await t.query('insert into schema_migrations (id) values ($1)', [m.id]);
    });
    applied.push(m.id);
  }
  return applied;
}
