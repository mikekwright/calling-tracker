---
name: create-milestone
description: "Create a milestone in the CALL project of the ticket tracker and put tickets in it. Use when asked to plan a release, phase or goal."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Create a milestone in CALL

Milestone tools are on the planner profile: if `create_milestone` is not in your tool
list, `whoami` shows it under hidden_tools; ask a workspace admin to switch your token.

1. `list_milestones` with `project: CALL` to make sure it doesn't exist yet.
2. `create_milestone` with `project: CALL`, `title`, a markdown `description` (the
   goal and what done means) and `due_on` when there is a date.
3. Put tickets in it with `update_ticket` (`milestone: WD-CALL-<n>`), and reply with
   the milestone key.
