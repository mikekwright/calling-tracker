---
name: search-answers
description: "Find answers in the ticket tracker (tickets, comments, architecture docs, history) before asking a person. Use when you need context on CALL decisions or past work."
---
<!-- stt-rules: WD-CALL 2026-11-28.34ddd0 -->

# Search for answers

1. `search` with the question's key words (and `project: CALL`): tickets,
   comments and architecture docs in one list.
2. `search_architecture` for design questions; `read_architecture` for the page.
3. `get_ticket` on the most relevant tickets (description, comments, last history
   lines) and `get_ticket_history` when you need who changed what.
4. Only if nothing answers it: `ask_question` on the ticket you are working on, then
   carry on with other work.
