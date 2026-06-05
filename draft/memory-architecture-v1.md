# Memory Architecture v1

## Goal

Define a stable memory model for two chat modes in this app:

- project-attached chats
- standalone chats

The design should keep current-turn context small while preserving enough continuity for long-running work.

## Entities

### Session

A `session` is one chat thread. It can exist:

- under a `project`
- without any `project`

Every session owns:

- raw `messages`
- a rolling `sessions.summary`

### Project

A `project` is a shared scope across multiple sessions. It owns:

- stable project memory
- searchable historical summaries for retrieval

### User

A `user` is the cross-session collaborator interacting with the app. User memory should be:

- global across all sessions
- shared across standalone chats and project chats
- focused on collaboration style rather than project facts

It should capture things like:

- name
- role
- timezone
- communication preferences
- workflow habits
- technical skill level
- recurring dislikes or pet peeves

## Memory Layers

The system uses five layers of context, ordered from freshest to oldest:

1. current user request
2. recent raw messages
3. session summary
4. user profile memory
5. project hot memory
6. cold memory retrieval results

The intended trust order is:

`current request > recent raw messages > session summary > user profile > hot memory > cold memory`

Implementation note:

- `session summary`, `project hot memory`, and `cold memory` exist in the current implementation.
- `user profile memory` is part of the target architecture, but should remain conceptual until persistence and update rules are intentionally added.
- v1 should not add a candidate table, automatic user profile writes, or a full rule engine yet.

## Implementation Status

Last updated: 2026-05-29

### Complete in current v1

- Standalone and project chats both support session-level compaction.
- Session compaction uses `sessions.summary` plus `messages.compacted`.
- The app keeps the latest raw message window and excludes compacted messages from default prompt assembly.
- Project hot memory is persisted in `projects.hot_memory`.
- Legacy `projects.project_user_memory` is treated as project-scoped conventions in prompt/display copy, not global user profile memory.
- Project cold memory is stored and retrieved through project-scoped `session_search`.
- Cold memory retrieval is trigger-based for history/follow-up cues.
- The dashboard displays hot memory, project-scoped conventions, and saved cold memory.

### Verified

- Standalone compaction was manually tested with session `7508227c-2f4d-4a61-b865-18b4d4cdd088`.
- That session had `26` messages total, `18` compacted messages, `8` raw messages, no `project_id`, and a populated `sessions.summary`.

### Deferred

- `user_profile_memory` table or persistence.
- Automatic user profile writes.
- `memory_candidates` table.
- Candidate extraction and candidate review UI.
- `session_compactions` audit table.
- Automatic confidence scoring or semantic dedupe across memory layers.

## Layer Responsibilities

### Recent Raw Messages

Purpose:

- preserve the most recent local conversation exactly
- preserve current wording, temporary constraints, and latest corrections
- avoid summary drift near the active frontier of the chat

Scope:

- session-local only

Current v1 rule:

- keep the most recent uncompacted raw messages in the session
- when uncompacted message count exceeds the threshold, compact older ones and keep the newest raw window

### Session Summary

Purpose:

- compress older history from one session
- preserve the active thread's local narrative without keeping every old message verbatim

Scope:

- session-local only
- valid for both project chats and standalone chats

It should answer:

- What has this chat already established?
- What local decisions or pending follow-ups still matter?

It should not become:

- a duplicate of project memory
- a full transcript
- a generic work log full of tool chatter

### Hot Memory

Purpose:

- store durable facts that should survive across sessions inside the same project

Scope:

- project-level
- only available when a session is attached to a project

It should answer:

- What stable facts define this project?
- What long-lived preferences or constraints should the assistant remember by default?

This layer is the project's long-term working memory, not the current chat's running transcript.

### User Profile Memory

Purpose:

- store durable information about how to collaborate with the user
- help the assistant adapt tone, pacing, assumptions, and explanation depth

Scope:

- user-level
- available to both standalone chats and project chats

It should answer:

- Who is this user in a durable way?
- How should the assistant communicate with them by default?
- What should the assistant assume they already know?

This layer is about collaboration style and user identity, not project state.

### Cold Memory

Purpose:

- retrieve relevant historical evidence from prior sessions or prior runs when the current request suggests history is needed

Scope:

- project-level retrieval only
- not included by default for standalone chats

It should answer:

- Is there a previous discussion or result relevant to this request?

Cold memory is evidence, not the main context backbone.

## Default Context Assembly

### Standalone Chat

Default prompt context:

- system prompt
- session summary, if present
- user profile memory, if implemented
- recent raw messages

No project hot memory or project cold memory should be used because there is no project scope.

### Project Chat

Default prompt context:

- system prompt
- user profile memory, if implemented
- project context
- session summary, if present
- hot memory, if present
- cold memory hits, only when retrieval is triggered
- recent raw messages

This keeps project-wide continuity and current-thread continuity separate.

## Compaction Model

### Why session-level compaction

Compaction should happen at the session layer because the problem being solved is:

- too much history inside one chat thread

The unit being compacted is still a group of `messages`, but the result belongs to the `session`.

### Data model

Use:

- `messages.compacted`
- `sessions.summary`

Do not introduce `session_compactions` in v1.

Rationale:

- `sessions.summary` already provides the active compressed context
- `messages.compacted` already tells us which raw rows are covered
- the system does not yet need compaction audit history

### Compaction behavior

When uncompacted raw messages exceed the configured threshold:

- summarize the older portion of the session
- rewrite `sessions.summary` from scratch using:
  - existing session summary
  - newly compacted messages
- mark those older raw messages as `compacted = 1`
- keep the most recent raw message window uncompressed

Important:

- `sessions.summary` should be replaced, not appended forever
- old raw messages should remain stored for inspection/debugging
- compacted messages should stop participating in default prompt assembly

## Write Rules

### What belongs in Session Summary

Put these into `sessions.summary`:

- the user's local goal in this chat
- session-local decisions
- temporary but still-active constraints
- important files, modules, or entities discussed in this session
- unresolved follow-ups specific to this thread
- concise rationale behind decisions made in this thread

Do not put these into `sessions.summary` unless briefly needed:

- stable project facts already promoted to hot memory
- permanent user preferences already promoted to user profile memory
- raw tool chatter
- verbose output logs
- detailed historical evidence that belongs in cold memory

### What belongs in User Profile Memory

Put these into user profile memory:

- preferred explanation depth
- preferred tone or communication style
- technical skill level
- timezone when it affects collaboration
- preferred workflow habits
- stable formatting preferences
- recurring dislikes that affect interaction quality

Examples:

- "Prefers concise answers unless asking for depth."
- "Comfortable with TypeScript and SQL; does not need basics explained."
- "Wants exact file names and concrete next steps."
- "Dislikes vague hand-wavy implementation advice."

Do not put these into user profile memory:

- project-specific architecture facts
- one-off frustrations from a single turn
- temporary task preferences that only apply to one session
- sensitive personal data unrelated to collaboration
- historical implementation details

### What belongs in Hot Memory

Put these into hot memory:

- stable architecture facts
- durable tech stack decisions
- naming or style conventions that should persist across sessions
- long-running plans or commitments that remain active beyond a single session

Do not put these into hot memory:

- user collaboration preferences that belong in user profile memory
- one-off debugging details
- temporary hypotheses
- ephemeral task state from a single chat
- details likely to be stale after one or two turns

### What belongs in Cold Memory

Store or retrieve these as cold memory:

- completed historical discussions
- prior run outcomes
- old design decisions
- archived summaries from prior sessions
- prior implementation notes that may become relevant again

Do not use cold memory for:

- default every-turn prompt stuffing
- replacing session continuity
- replacing hot memory for durable facts

## Promotion Rules

The intended flow is:

`raw messages -> session summary -> hot memory`

User profile memory follows a different flow:

`raw messages -> inferred durable user preference -> user profile memory`

Only promote content from session summary into hot memory when all are true:

- it is likely to matter in future sessions
- it is stable enough to survive across chats
- it reflects a real decision, preference, or durable fact
- it is not merely a short-lived implementation detail

Only promote content into user profile memory when all are true:

- it is about how the user prefers to work or communicate
- it is likely to remain true across multiple sessions
- it helps the assistant adapt explanations or workflow behavior
- it is not a project-specific fact

Examples of promotion candidates:

- "Use SQLite for the prototype state store."
- "Prefer exact file edits with approval in edit-disabled mode."
- "The dashboard is the main place to inspect sessions and memory state."

Examples that should stay session-local:

- "Need to verify one more edge case before merging."
- "The user is currently comparing two summary formats."
- "The agent hit a bad replace snippet and will retry."

## Conflict and Deduping Rules

Overlap will happen unless the system is explicit about priority.

### Priority

When memory layers disagree:

1. current user request wins
2. recent raw messages win over all older memory
3. session summary wins over user profile and hot memory for current-session local state
4. user profile wins for communication style and explanation defaults
5. hot memory wins for project facts and stable project constraints
6. cold memory is treated as historical evidence that may need verification

### Deduping guidance

If a fact is promoted into hot memory:

- keep it in session summary only temporarily
- let it fade out of later session summaries unless it remains locally relevant

If cold memory retrieval surfaces a fact already present in hot memory:

- treat the cold hit as confirmation or historical provenance
- do not repeat it prominently unless the user asked for history

If a collaboration preference is promoted into user profile memory:

- do not keep repeating it in session summaries
- only surface it in prompt construction as a behavioral hint

## Retrieval Triggers

Cold memory should be consulted when the user's request strongly suggests historical dependency.

Typical triggers:

- "continue"
- "resume"
- "previous"
- "earlier"
- "last time"
- "remember"
- "what did we decide"
- "follow-up"
- ambiguous short requests in a fresh session that likely depend on earlier project work

Cold memory should usually not trigger for:

- fully self-contained implementation tasks
- fresh standalone chats
- requests already resolvable from recent raw messages plus session summary

## Use Cases

### Use Case 1: Long Standalone Chat

The user opens a standalone chat and spends 40 turns refining one feature idea.

Expected behavior:

- older parts of the chat move into `sessions.summary`
- the newest raw messages remain uncompressed
- no project memory is injected

Why this works:

- standalone chats still get continuity
- no fake project dependency is introduced

### Use Case 2: Returning to a Project Chat

The user opens a project chat and says:

"Continue the schema cleanup from yesterday."

Expected behavior:

- session summary provides local thread continuity
- user profile memory adapts answer style and assumptions
- hot memory provides stable project facts
- cold memory may trigger if the request implies older project history outside the current session

Why this works:

- the model sees both the local thread and the shared project baseline

### Use Case 3: Cross-Session Project Preference

In one session, the team decides:

"Use SQLite for prototype persistence."

After this stabilizes, it should be promoted into hot memory.

Expected behavior later:

- a new project session should know SQLite is the default persistence choice
- this should not depend on reopening the original chat

### Use Case 4: Cross-Session User Preference

Across several chats, the user consistently prefers:

- concise answers
- concrete file references
- no basic TypeScript explanations

Expected behavior later:

- new standalone chats should inherit this interaction style
- new project chats should inherit it too
- this should not be stored as project hot memory because it is about the user, not the project

### Use Case 5: Historical Decision Audit

The user asks:

"Why did we reject the first schema design?"

Expected behavior:

- recent raw messages likely are not enough
- session summary may not contain the full reasoning
- cold memory retrieves the prior relevant summary or run outcome

Why this works:

- historical evidence is fetched only when needed

## What v1 explicitly does not solve

These are intentionally deferred:

- per-compaction audit history
- compaction rollback
- cross-project shared memory
- semantic deduping across hot and cold memory
- automatic confidence scoring for promoted memory

## Storage Recommendation

The logical design should include user profile memory now, but persistence should wait.

Recommended long-term shape:

- `user_profile_memory`
  - one durable record per user, or a small set of typed records

Recommended v1 simplification:

- keep the concept explicit in the architecture
- do not add persistence yet
- do not add automatic candidate writes yet
- do not wire user profile memory into prompt assembly until persistence exists
- do not overload project hot memory to simulate user profile memory

## Current V1 Implementation Boundary

V1 should stay deliberately small:

- keep session compaction with `sessions.summary` and `messages.compacted`
- keep project hot memory using existing `projects.hot_memory`
- keep cold memory using existing project-scoped `session_search`
- document user profile memory as a future first-class layer
- avoid implementing `memory_candidates` until we have evidence that automatic candidate extraction is useful

This keeps the current app moving while preserving a clear route to a fuller memory system.

## Future Extension: session_compactions

Do not add `session_compactions` yet.

Add it later only if we need one or more of:

- auditability of each compaction event
- recovery from a bad session summary
- replay or regeneration of compaction history
- explicit UI inspection of compacted segments

Until then:

- `sessions.summary` is the active compressed session context
- `messages.compacted` indicates coverage

## Operational Summary

In plain language:

- recent raw messages keep the chat feeling grounded
- session summary keeps a long chat coherent
- user profile memory keeps the assistant aligned with the person's preferred collaboration style
- hot memory keeps the project coherent across chats
- cold memory retrieves older evidence only when history matters

This separation should make both standalone chats and project chats predictable, compact, and easier to evolve.
