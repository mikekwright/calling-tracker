<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->
## Ticket tracker
- Work is tracked in workspace WD, project CALL, via the ticket-tracker MCP server.
- Start: call whoami, then my_inbox. Follow the ticket_workflow prompt.
- Before starting: claim_ticket. Keep the agent state current with set_agent_state
  (working / approval / question / review).
- Ask, don't guess: ask_question or request_approval, then carry on with other work.
- When waiting on a person: wait_for_inbox, don't poll.
- PR titles and commits start with the ticket key: [WD-CALL-123].

### Connection
- MCP server `ticket-tracker`: https://tickets.mikeanddede.com/mcp (token from the STT_TOKEN environment variable; never commit a token).
- Workspace WD, project CALL (Calling Tracker). Architecture docs: https://tickets.mikeanddede.com/w/wd/p/CALL/docs
- Rules version 2026-11-28.34ddd0. get_project_rules (project CALL) returns the current rules; when its version differs, update this file and the skills. Pass the version as rules_version to claim_ticket.

### Workflow
1. whoami, then my_inbox (answers, decisions, comments, mentions since last time).
2. Find or create the ticket: search_tickets and find_similar first; create_ticket returns possible duplicates unless allow_duplicate is true.
3. claim_ticket with a starting_prompt (your plan) and rules_version.
4. add_comment at checkpoints: plan, notable decisions, PR link.
5. request_review when done; set the ticket completed only once the review is accepted, unless the ticket says no_review_required.

### Conventions
- Keys: tickets and milestones WD-CALL-123 (the short form CALL-123 works in tools), tasks WD-CALL-123-T1. Moved items keep their old keys as aliases.
- Statuses: idea, todo (= backlog), up_next, in_progress, blocked, completed, cancelled, wont_do. Case-insensitive; aliases like "in progress", "up next", done.
- PR titles and commit subjects: [WD-CALL-123] Summary. Link the ticket in the PR body.
- Architecture docs: agents propose (propose_architecture_update with source_ticket), people approve. Set architecture_change on a ticket that changed the design.
- Errors: people quote references like E-7KQ2-9HX4; read them with get_error, find others with search_errors.

### Skills
- `create-ticket`: Create a ticket in the CALL project of the ticket tracker, after checking for duplicates. Use when asked to file, log or track new work or a bug.
- `create-milestone`: Create a milestone in the CALL project of the ticket tracker and put tickets in it. Use when asked to plan a release, phase or goal.
- `update-architecture`: Propose an update to the CALL architecture docs in the ticket tracker after a change to the design. Use when a ticket changed the architecture.
- `search-answers`: Find answers in the ticket tracker (tickets, comments, architecture docs, history) before asking a person. Use when you need context on CALL decisions or past work.
- `work-ticket`: Work a CALL ticket end to end with the ticket tracker: claim, checkpoints, review, completion. Use when asked to pick up, start or finish a ticket.
- `investigate-bug`: Investigate a bug in CALL using the tracker's captured errors. Use when a person reports a failure or quotes an error reference like E-7KQ2-9HX4.
- `inbox-requests`: Check the ticket tracker inbox and act on answers, decisions, comments and mentions. Use at the start of a session or when a reply says there are items for you.

## How work is run on this project

These are Michael's standards. They apply to every session, and they add to the tracker rules above.

### One ticket, one session, one branch, one pull request
- **No subagents for ticket work.** A ticket is worked in its own session, never by a subagent of another session. The manager session plans, creates tickets, starts sessions, merges and closes out; it does not do ticket work through subagents either.
- **The ticket links to its session.** When a session starts on a ticket, a comment goes on the ticket: `Session: <session URL>`.
- **The session is archived when its ticket is complete.** Not before: a ticket in review may still need changes.
- A ticket that depends on another waits until the other's pull request is merged, then branches from the updated `main`.

### Names
| Thing | Form | Example |
|---|---|---|
| Branch | ticket key and a short summary, lower case, hyphens, cut from `main` | `wd-call-15-board-screen` |
| Commit subject | `[KEY] Summary` | `[WD-CALL-15] Add stage tabs on phones` |
| Pull request title | `[KEY] Summary`, sentence case | `[WD-CALL-15] Board screen by person and by calling` |
| Session title | `KEY Short summary` | `WD-CALL-15 Board screen` |

- Never commit to `main` directly. Everything reaches `main` through a pull request.
- The pull request body links the ticket and the session, and says what was checked and what was not.

### Steps for a ticket session
1. `whoami`, `my_inbox`, then `get_ticket`. Read the description, comments and starting prompt.
2. `claim_ticket` with your plan and the rules version. If the assignee's In progress column is full, claim with `start: false` and carry on.
3. Confirm the ticket has a `Session:` comment linking this session; add it if not.
4. Work on the ticket's branch. Stay inside the ticket's scope; if something outside it must change, say so on the ticket instead of changing it.
5. Check the work the way the ticket's "Done when" says, and say plainly what was and was not checked.
6. Open the pull request into `main`, comment its link on the ticket, and `request_review`.
7. Tell the manager session the pull request is ready, if you were given its id.

The manager's side (starting sessions, linking, merging, archiving) is in the `ticket-session` skill.

## This repository

Calling Tracker: a board for a ward's calling changes, from proposal to complete.

### Hard rules
- **No real people.** Sample data, tests, screenshots and commit messages use invented names only.
- **No design files in the repository.** Mockups live on the design canvas and in the tracker.
- **No connection to Church systems.** Data is typed in or uploaded as JSON (`docs/import-format.md`).
- **Nothing is served without sign-in** except in `AUTH_MODE=dev`, which is refused in production.

### Layout
- `src/db/` – one adapter over two Postgres backends (`pg` when `DATABASE_URL` is set, PGlite otherwise) and the migrations, kept in code.
- `src/domain/` – all behaviour. `workflow.ts` holds the rules; `board.ts` the read queries; `transfer.ts` JSON import/export; `seed.ts` the sample ward.
- `src/server/` – `api.ts` is the whole JSON API (one catch-all route); `auth.ts` and `passkeys.ts` handle sign-in.
- `src/app/` – the Next.js pages. Screens call the API only; they never import `src/db` or the rule functions.
- `tests/` – Vitest, running against in-process Postgres.

### Conventions
- A rule that refuses something throws `RuleError(code, message)`; the message is shown to people as written, so write it for them.
- Every change to data goes through a function in `src/domain` and writes an event with the actor.
- Each change (one call or one release) carries its own stage. A card is a group of changes sharing a stage; never store cards.
- Controls are at least 44 px and work with keyboard, mouse and touch. Desktop, tablet and phone are equal.

### Commands
- `npm run dev` – local server on an in-process database kept outside the project, in `~/.local/state/calling-tracker/<checkout>/pglite` (`PGLITE_DIR` overrides; `SEED=1 AUTH_MODE=dev npm run dev` for sample data). Works at `localhost` and `127.0.0.1`.
- `npm test`, `npm run typecheck`, `npm run build`.
- `nix run` – local Postgres with sample data; `nix develop` – tools.
