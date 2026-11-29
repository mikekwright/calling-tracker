---
name: work-ticket
description: "Work a CALL ticket end to end with the ticket tracker: claim, checkpoints, review, completion. Use when asked to pick up, start or finish a ticket."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Work a ticket end to end

1. `get_ticket <key>` (or `next_ticket` to pick one): read the description, comments
   and starting prompt.
2. `claim_ticket <key>` with `starting_prompt` (your plan) and `rules_version` (the
   stt-rules stamp at the top of your rules file).
3. Work on a branch; commits and the PR title start with `[WD-CALL-<n>]`.
4. `add_comment` at checkpoints: the plan, notable decisions, the PR link. Keep the
   agent state current (`set_agent_state`); ask with `ask_question` or
   `request_approval` instead of guessing.
5. When done, `request_review` and `wait_for_inbox` for the answer. Set the status to
   completed only once the review is accepted, unless the ticket says
   no_review_required. If the design changed, set `architecture_change` and propose
   the docs update.
