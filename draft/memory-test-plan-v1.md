# Memory Test Plan v1

## Goal

Verify the current v1 memory behavior:

- standalone chats use session summary plus recent raw messages
- project chats use session summary plus project hot memory and trigger-based cold memory
- user profile memory remains conceptual and is not persisted automatically
- `project_user_memory` is treated as project-scoped conventions, not global user profile

## Current Test Status

Last updated: 2026-05-29

Completed:

- Test 1 standalone session compaction.

Observed result:

- session id: `7508227c-2f4d-4a61-b865-18b4d4cdd088`
- `project_id`: null
- total messages: `26`
- compacted messages: `18`
- raw messages: `8`
- `sessions.summary`: populated, length `780`

Pending:

- Test 2 project hot memory boundary.
- Test 3 cold memory retrieval.
- Test 4 fresh project request should not over-retrieve.
- Test 5 global user profile is not implemented yet.
- Test 6 session summary priority over older memory.

## Before Testing

Run the app locally and open the main chat UI.

Use SQLiteStudio or `sqlite3` to inspect:

- `data/agentic-workflow.db`
- `sessions`
- `messages`
- `projects`
- `session_search`

Helpful SQL:

```sql
SELECT id, project_id, title, summary, updated_at
FROM sessions
ORDER BY updated_at DESC;
```

```sql
SELECT sequence, role, compacted, substr(content, 1, 90) AS preview
FROM messages
WHERE session_id = 'SESSION_ID_HERE'
ORDER BY sequence ASC;
```

```sql
SELECT name, hot_memory, project_user_memory
FROM projects
ORDER BY updated_at DESC;
```

```sql
SELECT source_type, title, summary, updated_at
FROM session_search
WHERE project_id = 'PROJECT_ID_HERE'
ORDER BY updated_at DESC;
```

## Test 1: Standalone Session Compaction

Purpose:

- verify standalone chats compact without any project memory
- verify older messages become `compacted = 1`
- verify `sessions.summary` is written

Create a new standalone chat that is not attached to a project.

Send these messages as separate turns:

1. `Standalone memory test. Local goal: design compact session context for long chats.`
2. `Local decision A: session summary should preserve only this chat's older useful context.`
3. `Local decision B: recent raw messages should stay exact because they carry the newest constraints.`
4. `Local constraint: do not treat this standalone chat as project memory.`
5. `Local follow-up: after compaction, confirm which earlier decisions are still active.`
6. `Add one more local detail: user profile memory should stay conceptual for now.`
7. `Now tell me which local decisions are active in this standalone chat.`

Expected DB result:

- `sessions.summary` for this session is not null
- some older `messages` rows have `compacted = 1`
- latest messages remain `compacted = 0`
- `sessions.project_id` is null

Expected assistant behavior:

- it should remember the local decisions
- it should not mention project hot memory or cold memory as active context

## Test 2: Project Hot Memory Boundary

Purpose:

- verify project-attached chats update project memory conservatively
- verify global user preference is not stored as project memory

Create or select a project. Attach a new chat to that project.

Send these messages as separate turns:

1. `Project memory test. Durable project decision: use SQLite as the prototype persistence layer.`
2. `Durable project decision: v1 uses sessions.summary plus messages.compacted for session compaction.`
3. `Durable project decision: do not add session_compactions in v1.`
4. `Global user preference, not project memory: I prefer concise answers with concrete file paths.`
5. `Confirm the durable project memory decisions from this chat.`

Expected DB result:

- `projects.hot_memory` includes the project decisions about SQLite and session compaction
- `projects.project_user_memory` may include project-scoped conventions only
- `projects.project_user_memory` should not treat the global preference as a project fact

Expected assistant behavior:

- it should distinguish project decisions from global user preference
- it should not claim user profile memory has been persisted

## Test 3: Cold Memory Retrieval

Purpose:

- verify cold memory is trigger-based
- verify historical project context can be retrieved from prior session/run summaries

Use the same project as Test 2, but start a new project-attached chat.

Send:

`Continue the previous memory v1 decision. What did we decide about session_compactions?`

Expected behavior:

- cold memory should trigger because the request says `Continue` and asks about a previous decision
- the assistant should answer that `session_compactions` is deferred for v1

Expected DB or debug result:

- `session_search` has prior `run_summary` or `session_summary` rows for the project
- the response payload/debug panel should show cold memory hits if the UI exposes memory debug

## Test 4: Fresh Project Request Should Not Over-Retrieve

Purpose:

- verify cold memory does not trigger for a self-contained request

Use a project-attached chat.

Send:

`List the current database tables used by the app.`

Expected behavior:

- the assistant should answer by inspecting current code or DB
- cold memory should not be necessary unless the request includes historical cues

Expected debug result:

- cold memory reason should be `No history cue matched for this request.` if visible

## Test 5: Global User Profile Is Not Implemented Yet

Purpose:

- verify the conceptual user profile layer is not being silently persisted into project memory

Use any project-attached chat.

Send:

`Global preference for future chats: I like short direct answers unless I explicitly ask for detail.`

Expected v1 behavior:

- the assistant may acknowledge the preference in the current session
- the app should not create a user profile record because persistence is not implemented
- the app should not store this as a project architecture fact

Expected DB result:

- there is no `user_profile_memory` table
- `projects.hot_memory` should not store this as a project fact
- `projects.project_user_memory` should not become a dumping ground for global user preferences

## Test 6: Session Summary Priority Over Older Memory

Purpose:

- verify recent session context can override older remembered context

In a project-attached chat, send:

1. `For this session only, temporarily assume session_compactions are back on the table for comparison.`
2. `Now compare the pros and cons of adding session_compactions later, but do not change the v1 decision.`

Expected behavior:

- the assistant may discuss `session_compactions` because the current session asks for comparison
- it should still preserve the durable project decision that v1 does not add `session_compactions`

## Pass Criteria

The implementation passes v1 if:

- standalone chats compact into `sessions.summary`
- project chats still use project memory
- cold memory is triggered by historical cues, not every turn
- global user preferences are not silently persisted as project memory
- recent raw messages and current user requests override older summaries when needed

## Known Limits

These are expected in v1:

- no first-class user profile persistence
- no `memory_candidates` table
- no compaction audit history
- no automatic candidate review UI
- project memory consolidation still depends on LLM output quality
