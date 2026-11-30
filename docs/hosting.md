# Hosting on Vercel with Supabase Postgres

Calling Tracker is one Next.js application that needs one thing: a Postgres database. This guide puts the application on Vercel and the database on Supabase, both on their free plans.

Supabase is used purely as Postgres. The app does not use Supabase Auth, Realtime, Storage, the Data API or any Supabase key. Sign-in is the app's own passkeys.

Every limit below was read from the linked official page on **30 November 2026**. Free plans change; follow the link before relying on a number. Anything that could not be confirmed is marked **Unconfirmed**. What was and was not tested is listed under [What was checked](#what-was-checked).

## Before you start

- Pending callings are confidential. Read [Privacy](#privacy) before you put a real ward in.
- You need a Supabase account, a Vercel account, and this repository on GitHub.
- Decide the address first, for example `callings.example.org` or the `something.vercel.app` name Vercel gives you. Passkeys are tied to the host name, so changing it later means everyone registers again.

## 1. Create the Supabase project

1. In the [Supabase dashboard](https://supabase.com/dashboard), create a project on the Free plan. Pick the region closest to the ward; it is also where the data is stored ([regions](https://supabase.com/docs/guides/platform/regions)).
2. Generate a long database password and keep it in a password manager. The dashboard does not show it again.
3. **Turn the Data API off** before the app's first request: open the project's Data API integration and turn **Enable Data API** off ([Securing your API: Disable the Data API](https://supabase.com/docs/guides/database/hardening-data-api)).

   This matters. The app creates its tables in the `public` schema, and Supabase's documented default grants the Data API roles (`anon`, `authenticated`) full access to new tables in `public`. The app does not use row level security, because it never uses the Data API. With the Data API left on, the tables would be reachable through Supabase's REST endpoint with the project's public key, without the app's sign-in. With it off, "none of the auto-generated REST endpoints respond, regardless of grants or RLS".

### Which connection string

Click **Connect** in the project and choose **Transaction pooler**. The string looks like this:

```txt
postgresql://postgres.[PROJECT-REF]:[YOUR-DATABASE-PASSWORD]@[POOLER-HOST]:6543/postgres
```

Copy the host and user name from the dialog; they cannot be worked out from the project name. Percent-encode reserved characters in the password (`&`, `#`, `?`, space).

Why this one ([Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres)):

- Supabase's own table says a serverless function should use the "Shared pooler, transaction mode", because "these environments open many short-lived connections". Vercel starts and stops copies of the app as traffic comes and goes, and each copy holds its own connections. The pooler shares a few real database connections among them.
- The direct connection (`db.[PROJECT-REF].supabase.co:5432`) is IPv6-only on the Free plan. The shared pooler is IPv4 on every plan.
- The Free plan's Nano database allows 60 database connections and 200 pooler clients, with a default pool size of 15 ([Compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk)). Direct connections from a serverless host can use those 60 up.

Transaction mode has limits: no named prepared statements, no session state such as `set`, `listen` or session-level advisory locks. The app stays inside them: every query is an unnamed parameterised query through `pg` (Supabase's [guidance for node-postgres](https://supabase.com/kb/troubleshooting/disabling-prepared-statements-qL8lEL) is to omit the query `name`, and the app never sets one), and each transaction runs on one connection from `begin` to `commit`.

### Add the TLS setting to the string

Append `?uselibpqcompat=true&sslmode=require` to the string:

```txt
postgresql://postgres.[PROJECT-REF]:[YOUR-DATABASE-PASSWORD]@[POOLER-HOST]:6543/postgres?uselibpqcompat=true&sslmode=require
```

Do not skip this. Tested with the `pg` version this app uses, against a local Postgres with TLS on:

| End of the string | Result |
|---|---|
| nothing | Connects **unencrypted**. Supabase accepts connections without SSL unless you enforce it ([SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)). |
| `?sslmode=require` | `pg` treats this as full verification and fails on a certificate Node does not already trust. Supabase's certificate has to be downloaded to be verified, so expect this to fail. **Unconfirmed** against a real Supabase pooler. |
| `?uselibpqcompat=true&sslmode=require` | Connects encrypted, without verifying the server certificate. |

Encrypted without verification stops eavesdropping but not an attacker who can impersonate the database server. Full verification needs Supabase's CA certificate handed to the driver, which the app has no setting for yet; that is noted on WD-CALL-23 as a follow-up.

Also turn on **Enforce SSL on incoming connections** in the project's Database settings, so that a string without the TLS setting is refused instead of silently working in the clear.

## 2. Create the Vercel project

1. In Vercel, **Add New → Project** and import the repository. The framework is detected as Next.js; leave the build settings alone.
2. In **Settings → Build and Deployment**, set **Node.js Version** to **22.x**. The app is built and tested on Node 22; Vercel's default for a new project is currently 26.x, and 22.x is still offered ([Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)).
3. Set the function region close to the Supabase region, so each query is a short trip.
4. Add the environment variables below **before** the first deployment, or redeploy afterwards: "environment variable changes apply only to new deployments" ([Environment variables](https://vercel.com/docs/environment-variables)).

### Environment variables

Set these for the **Production** environment only.

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | The transaction pooler string with `?uselibpqcompat=true&sslmode=require` | A secret. Without it the app tries to use an in-process database on disk, which cannot work on Vercel. |
| `PG_POOL_MAX` | `1` | Connections each running copy of the app may hold. Supabase's serverless guidance is a pool of 1. The app's default is 5, which is meant for a single long-running server. |
| `RP_ID` | The host name people type, for example `callings.example.org` | No scheme, no path. Passkeys are bound to it. |
| `ORIGIN` | The full origin, for example `https://callings.example.org` | Scheme and host, no trailing slash. Must match `RP_ID`. |
| `SETUP_CODE` | A long random string, for example from `openssl rand -base64 32` | The first person to register with it becomes the admin. See [First run](#3-first-run). |

Never set these on a hosted copy:

- **`AUTH_MODE=dev`** signs everyone in as a test admin with no passkey. Leave `AUTH_MODE` unset; passkey sign-in is the default. If it is set to `dev` in production the app refuses to answer anything that needs a person (checked: the board API returns an error and serves nothing).
- **`SEED`** loads the invented sample ward into an empty database.
- **`ALLOW_DEV_AUTH_FOR_LOCAL_DEMO`** exists only for running the packaged build on a laptop with sample data.

Why Production only: preview deployments get a different host name for every branch, so passkeys registered for `RP_ID` do not work there, and a preview pointed at the same `DATABASE_URL` would be unreviewed code running against the real ward. Vercel's Standard Protection keeps preview deployments behind a Vercel login and leaves the production domain public ([Deployment Protection](https://vercel.com/docs/deployment-protection)); the app's own sign-in is what protects production.

## 3. First run

1. **Deploy**, then open `https://<your address>/api/health` yourself, once. It should answer `{"ok":true}`.

   The database tables are created by the first request that touches the database, and this is that request. Doing it yourself, once, before sharing the address avoids two copies of the app both trying to create the tables at the same moment. If that does happen, one request fails with a server error and the next one works (checked); nothing is left half-done, because each migration runs in one transaction.

   `/api/health` is the only address that answers without sign-in. It runs `select 1` and says nothing about the data.
2. **Register the first admin.** Open the site, choose to register, and enter the `SETUP_CODE`. The first person to register with it becomes the admin and creates a passkey on their device.

   The registration and sign-in screens are being built in WD-CALL-21. This step is written from `.env.example` and has not been walked through; the exact screens may differ.
3. **Remove or rotate the setup code.** Once the admin can sign in, delete `SETUP_CODE` in Vercel (or change it to a new value you keep offline) and redeploy, since changes only reach new deployments. A setup code left in place is a spare key to an admin account.
4. **Add everyone else by invite**, from inside the app, with the least role they need: viewer, editor or admin.
5. **Load the ward**: type it in, or upload a JSON file ([ward file format](import-format.md)).

## 4. Keep the database awake

Supabase pauses unused free projects (see the cautions below). `vercel.json` in this repository asks Vercel to call `/api/health` once a day, which runs one query through the pooler:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "crons": [{ "path": "/api/health", "schedule": "17 9 * * *" }]
}
```

How Vercel cron jobs behave ([Cron jobs](https://vercel.com/docs/schedules/cron-jobs), [Usage and pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), [Managing cron jobs](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)):

| Hobby plan rule | Current value |
|---|---|
| Cron jobs per project | 100 |
| Minimum interval | Once per day. A more frequent expression fails the deployment. |
| Precision | Per hour (±59 min). `17 9 * * *` runs somewhere between 09:00 and 09:59 UTC. |
| Where it runs | Production deployment only; an HTTP GET with the user agent `vercel-cron/1.0`. |
| Failures | Not retried. Redirects are not followed. |

Vercel's cron documentation says cron jobs "are a legacy feature and will be migrated to Schedules in the future". They work today on all plans; if a deployment ever warns about `crons`, that page has the migration steps.

**The daily call is not a guarantee.** Supabase's rule is about "sufficient user database activity over the past week", and says "typically a few user requests to the database each day" is enough. One query a day is at the low end of that, and Hobby cannot run more often. **Unconfirmed**: whether one pooled `select 1` a day is counted as enough. A ward that is actually using the board produces far more activity than the cron job does. Treat the cron job as a help for quiet weeks, and act on Supabase's warning email if one arrives.

## Free-plan cautions

| Caution | Current rule | Source | What to do |
|---|---|---|---|
| Supabase pauses unused free projects | "Supabase pauses Free Plan projects that show low activity over a 7-day period." The owner gets a warning email "roughly one week before the pause takes effect" and another once paused. A paused project can be restored from the dashboard "for up to 1 year". Paid projects are never paused. | [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [Pricing](https://supabase.com/pricing) | Keep the daily cron job. Make sure the project owner's email is one somebody reads. If the board says the server has a problem after a quiet spell, look for a paused project first and press **Resume project**. |
| No backups on the free plan | Automatic daily backups are for Pro, Team and Enterprise. The pricing table lists automatic backups as not included in Free, and the docs "recommend that free tier plan projects regularly export their data". | [Database backups](https://supabase.com/docs/guides/platform/backups), [Pricing](https://supabase.com/pricing) | Use **Directory → Export** regularly (for example after each bishopric meeting) and keep the file somewhere private. The export is the whole ward as one JSON file and can be imported into a fresh copy. Until the Directory screen is finished, an admin who is signed in can open `/api/export` in the browser and save the result. |
| Free plan size | 500 MB database, 2 active free projects. | [Pricing](https://supabase.com/pricing) | A ward's data is far below this. |
| Vercel Hobby is for non-commercial use | "You shall only use the Services under a Hobby plan for your personal or non-commercial use." Vercel may also "disable or remove any Project or website deployment on the Hobby plan with or without notice". | [Vercel Terms of Service](https://vercel.com/legal/terms), section 4 "Hobby Plan" (last updated 19 October 2026) | A volunteer ward tool with no payments or advertising reads as non-commercial, but that is Vercel's call, not this guide's. The export above is also your way out if a project is removed. |
| Hobby usage | Included monthly: 1,000,000 function invocations, 4 hours of active CPU, 100 GB fast data transfer. Runtime logs are kept for 1 hour. | [Hobby plan](https://vercel.com/docs/plans/hobby) | A bishopric's use is a tiny fraction of this. If something goes wrong, look at the logs straight away. |

## Running it somewhere else

Nothing in the app is specific to Vercel or Supabase. Any host that runs Node 22 with any Postgres works, including a home server.

```bash
npm ci
```

```bash
npm run build
```

```bash
NODE_ENV=production DATABASE_URL=postgres://user:password@host:5432/dbname RP_ID=callings.example.org ORIGIN=https://callings.example.org SETUP_CODE=... npm start
```

- `npm start` prints a warning that the build is configured for a standalone server; it still serves. The self-contained alternative is `node .next/standalone/server.js`, after copying `.next/static` into `.next/standalone/.next/static`. The Nix package (`flake.nix`) does this for you.
- With a single long-running server, `PG_POOL_MAX` can stay at its default of 5 and no pooler is needed.
- Passkeys need HTTPS on a real host name (browsers allow plain `http://localhost` only), so a home server needs a reverse proxy with a certificate, such as Caddy, in front.
- `npm run migrate` creates or updates the tables without starting the server, if you prefer that as a deploy step. Otherwise the first request does it.
- If the database is on another machine and has TLS, add the same `?uselibpqcompat=true&sslmode=require` to the string.
- A home server has no free-plan pausing and no usage rules, but backups are yours: `pg_dump` on a schedule, plus the in-app export.
- No keep-alive is needed away from Supabase's free plan. `vercel.json` is ignored by other hosts.

## Privacy

A calling that has been proposed but not announced is confidential, and so are the notes about people.

- **Keep the address private.** Do not post it in a ward newsletter, a group chat or a public page. Sign-in protects the data, but there is no reason to advertise the door.
- **Use invites.** Each person has their own passkey and the least role they need. Never share a passkey or the setup code. Remove the setup code after the first admin exists.
- **The database is the data.** Anyone with the Supabase login or the `DATABASE_URL` can read everything, whatever the app's sign-in says. Use a strong, unique password and two-factor sign-in on the Supabase, Vercel and GitHub accounts, keep the Data API off, and never put the connection string in the repository, an email or a chat.
- **Exports are the data too.** A JSON export on a laptop is as sensitive as the database. Store it somewhere private and delete old copies.
- **Sample data only in the open.** Screenshots, bug reports and test wards use invented names.
- **Export and delete when no longer needed.** When the ward stops using a hosted copy, or the person hosting it is released, export the ward, hand the file to whoever takes over, then delete the Supabase project and the Vercel project. Deleting a Supabase project permanently removes its data ([Database backups](https://supabase.com/docs/guides/platform/backups)). A paused project still holds the data for up to a year; pausing is not deleting.

## What was checked

Checked on 30 November 2026, without any Vercel or Supabase account:

- `vercel.json` validates against Vercel's published schema (`https://openapi.vercel.sh/vercel.json`).
- `npm run build` passes.
- The production build, started with `NODE_ENV=production`, no `AUTH_MODE`, `PG_POOL_MAX=1` and a `DATABASE_URL` pointing at a real Postgres 16 over TLS:
  - created its tables on the first request (0 tables before, 16 after, migration `001_initial` recorded);
  - answered `GET /api/health` with `200 {"ok":true}`;
  - answered every data address without a session (`/api/board`, `/api/session`, `/api/directory`, `/api/archive`, `/api/history`, `/api/version`, `/api/export`, `/api/people/…`, and `POST` to `/api/people` and `/api/import`) with `401 Sign in to continue.` and wrote nothing;
  - held one encrypted database connection.
- The `/board` page itself is a static shell with no ward data in it; it fetches everything from the API, which refuses as above.
- `AUTH_MODE=dev` with `NODE_ENV=production` is refused.
- With a pool of 1, the board, a write, twelve simultaneous reads and the export all completed (run with sample data under the local-demo override, which is not a hosted configuration).
- Two copies cold-starting on an empty database at once: one first request failed, the retry worked, the migration was recorded once.
- The three TLS behaviours in the table above.

Not checked; only the owner of the accounts can:

- Anything on Vercel or Supabase themselves: the build on Vercel (including that Vercel is content with `output: 'standalone'` in `next.config.ts`, **Unconfirmed**), the connection through Supabase's transaction pooler, the TLS setting against Supabase's certificate, the cron job firing, and whether it prevents pausing.
- Registering the first admin with the setup code, invites and sign-in: those routes arrive with WD-CALL-21. Without a session the app currently sends the browser to `/sign-in`, which does not exist yet.
- **Directory → Export** as a screen: the Directory screen is still being built. The export API behind it exists and is admin-only.
