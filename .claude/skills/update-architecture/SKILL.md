---
name: update-architecture
description: "Propose an update to the CALL architecture docs in the ticket tracker after a change to the design. Use when a ticket changed the architecture."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Update the CALL architecture docs

Agents propose; a person approves.

1. `list_architecture` with `project: CALL`, then `read_architecture` for the page
   you change (or `search_architecture` to find it).
2. `propose_architecture_update` with `project: CALL`, the page `path`, `mode`
   (`replace_section` with `section`, or `append`/`replace`), the new markdown `body`, a
   one-line `summary` and `source_ticket` (the ticket whose change this documents).
3. Comment the proposal on the ticket and carry on; the reviewer's decision arrives in
   your inbox.
