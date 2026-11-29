---
name: investigate-bug
description: "Investigate a bug in CALL using the tracker's captured errors. Use when a person reports a failure or quotes an error reference like E-7KQ2-9HX4."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Investigate a bug

1. A reference (E-7KQ2-9HX4) was quoted: `get_error` with it. Otherwise
   `search_errors` with the symptom (`query`, `where`, `ticket`, `since`).
2. Open the file at the top app frame and read the code around that line; check the
   occurrences' ticket and request id.
3. Search for an existing ticket (`search_tickets`); otherwise create one (see the
   create-ticket skill) with the reference, the stack trace's top frames and the steps.
4. After the fix is merged, `resolve_error` (planner profile) or ask an admin to
   resolve it, naming the ticket that fixed it.
