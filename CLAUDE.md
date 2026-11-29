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
