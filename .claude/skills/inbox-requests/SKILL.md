---
name: inbox-requests
description: "Check the ticket tracker inbox and act on answers, decisions, comments and mentions. Use at the start of a session or when a reply says there are items for you."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Inbox and requests

1. `my_inbox`: answers to your questions, approval decisions, review results,
   comments and mentions, unblocked tickets since last time.
2. Act on each: continue the approved work, apply review feedback, answer comments with
   `add_comment`. `get_request` shows one request in full.
3. When you are waiting on a person, `wait_for_inbox` (don't poll); pick other work
   with `next_ticket` meanwhile.
