# Calling Tracker

A board for a ward's calling changes: who could serve where, who has been selected, and where each call and release stands until it is recorded, set apart and complete.

All names in this repository are invented. There is no connection to any Church system; a ward is typed in or uploaded as a JSON file.

## Run it locally

With Nix (local Postgres, sample data, no sign-in):

```bash
nix run
```

Then open http://127.0.0.1:3000. See [With Nix](#with-nix) for the options.

With Node 22 (in-process database, no setup):

```bash
npm install
```

```bash
SEED=1 AUTH_MODE=dev npm run dev
```

Then open http://localhost:3000 (http://127.0.0.1:3000 works too).

The database is kept outside the project, in `~/.local/state/calling-tracker/<checkout>/pglite` (or under `$XDG_STATE_HOME`), one per checkout; the server prints the folder when it opens it. Set `PGLITE_DIR` to keep it somewhere else, and delete the folder to start again.

If a page keeps reloading itself under `npm run dev`, stop the server, delete the `.next` folder and start it again. This has been seen after `npm run build` in the same checkout, with the development server's hot-reload socket reporting "HMR hash mismatch".

## With Nix

The flake needs Nix with flakes enabled. Nothing else has to be installed.

| Command | What it does |
|---|---|
| `nix run` | Starts the built app on a private Postgres with the invented sample ward and no sign-in. |
| `nix run . -- --reset` | The same, after deleting that database. |
| `nix build` | Builds the app into `result/`; `result/bin/calling-tracker` starts it. |
| `nix develop` | A shell with Node 22 and the PostgreSQL 17 tools (`psql`, `initdb`, `pg_ctl`). |
| `nix flake check` | Builds the app and runs the type check and the tests. |

`nix run` keeps its database in `~/.local/state/calling-tracker/pg` (or under `$XDG_STATE_HOME`) and uses it again next time. Postgres listens on a unix socket in that folder only, never on a network port, and stops when you press Ctrl-C. The app listens on `127.0.0.1` only; choose another port with `PORT=3100 nix run`. It will not run as root, because Postgres refuses to.

`result/bin/calling-tracker` is the same build a hosted copy would use. It reads `PORT` (default 3000), `HOSTNAME` (default all addresses) and the settings under [Configuration](#configuration). Given a `DATABASE_URL` it creates its tables in that database the first time it is used, and it requires sign-in:

```bash
DATABASE_URL=postgres://user:password@host:5432/database result/bin/calling-tracker
```

## Test

```bash
npm test
```

```bash
npm run typecheck
```

## Configuration

See [`.env.example`](.env.example). The only thing that differs between a laptop and a hosted copy is configuration:

| Setting | Local | Hosted |
|---|---|---|
| `DATABASE_URL` | unset (in-process) or a local Postgres | the Postgres connection string |
| `PGLITE_DIR` | unset (a folder under `~/.local/state/calling-tracker/`), or where to keep the in-process database | not used |
| `DATABASE_CA_CERT` | unset | the CA certificate of the database server, when it is on another machine |
| `DATABASE_ALLOW_UNENCRYPTED` | unset | unset; `1` only for a database on a private network you trust |
| `AUTH_MODE` | `dev` | `passkey` (the default) |
| `SEED` | `1` for sample data | unset |

Changes are only accepted from the site's own pages: from `ORIGIN` when it is set, otherwise from the address the browser opened on this machine (`localhost` or `127.0.0.1`).

## More

- [Ward file format](docs/import-format.md)
- [Hosting on Vercel with Supabase Postgres](docs/hosting.md)
- [How the code is laid out](CLAUDE.md#this-repository)
