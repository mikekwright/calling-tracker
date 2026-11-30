---
name: ticket-session
description: "Start, link and close out one session per CALL ticket. Use when acting as the manager: handing a ticket to its own session, checking on ticket sessions, merging their pull requests, or archiving sessions for completed tickets. Never use subagents for ticket work."
---

# One session per ticket

Project standard (see "How work is run on this project" in `CLAUDE.md`): each ticket is worked in its own session, on its own branch, with its own pull request. The ticket links to the session, and the session is archived when the ticket is complete. Do not use subagents for ticket work.

## Start a ticket's session

1. Check the ticket is ready: its description says what "done" is, and every ticket it depends on has its pull request merged into `main`.
2. Choose the branch name: the ticket key and a short summary, lower case with hyphens, for example `wd-call-15-board-screen`.
3. Create the session with `create_session`:
   - `title`: `WD-CALL-15 Board screen`
   - `source_url`: this repository; `source_revision`: `main` (or the ticket's branch if it already exists)
   - `outcome_branch`: the branch name, so the session pushes exactly there
   - `prompt`: the ticket key, the branch name, the pull request title to use, the manager session's id to report back to, and anything the ticket does not already say. Tell it to read `CLAUDE.md` first. Do not paste the whole ticket; the session reads it.
   - Never `permission_mode: plan` (it waits for a person).
4. Link it: `add_comment` on the ticket with `Session: https://claude.ai/code/<session id>`.
5. Start independent tickets together; start dependent ones only after what they depend on is merged.

## While sessions run

- Do not poll. A session reports back with a message, and the ticket's review request arrives in the tracker inbox.
- To check on one, use `get_session` (a `status_bucket` of `failed` means its last turn errored) and `list_events` with kinds `["result"]`.
- To redirect one, `send_message` to it. Do not do its work for it in another session.

## Close out

1. When a session's pull request is ready: read the diff, run or read the checks, and confirm the title is `[WD-CALL-15] Summary` and the base is `main`.
2. Merge the pull request once the ticket's review is accepted (or the ticket says no review is required).
3. Set the ticket to completed.
4. `archive_session` for that ticket's session. Archive only after the ticket is completed: a ticket still in review may need the session again.
5. Start any ticket that was waiting on this one.
