# Calling Tracker

A board for a ward's calling changes: who could serve where, who has been selected, and where each call and release stands until it is recorded, set apart and complete.

All names in this repository are invented. There is no connection to any Church system; a ward is typed in or uploaded as a JSON file.

## Run it locally

With Nix (local Postgres, sample data, no sign-in):

```bash
nix run
```

With Node 22 (in-process database stored in `.data/`):

```bash
npm install
```

```bash
SEED=1 AUTH_MODE=dev npm run dev
```

Then open http://localhost:3000.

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
| `AUTH_MODE` | `dev` | `passkey` (the default) |
| `SEED` | `1` for sample data | unset |

## More

- [Ward file format](docs/import-format.md)
- [Hosting on Vercel with Supabase Postgres](docs/hosting.md)
- [How the code is laid out](CLAUDE.md#this-repository)
