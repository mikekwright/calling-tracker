---
name: create-ticket
description: "Create a ticket in the CALL project of the ticket tracker, after checking for duplicates. Use when asked to file, log or track new work or a bug."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Create a ticket in CALL

1. Search first: `search_tickets` with the key words, then `find_similar` with the
   title and description. If a ticket already covers it, add a comment there
   (`add_comment`) instead of creating a new one.
2. `create_ticket` with `project: CALL`, a short `title` (≤ 200 characters), a
   markdown `description` (what, why, done when), `type` (feature, bug, chore…),
   `priority` and `size` when known.
3. If it returns possible duplicates, read them; pass `allow_duplicate: true` only when
   none of them is the same work.
4. Reply with the new key (e.g. WD-CALL-123) and its link.
