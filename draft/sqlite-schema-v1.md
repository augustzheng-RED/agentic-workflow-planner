# SQLite Schema v1

This document defines the first-pass SQLite schema for the agentic workflow planning spike.

The goal of this schema is to support:

- session persistence
- multi-turn chat history
- provider/model tracking
- token usage tracking
- workflow task state
- tool call logging
- explicit memory storage
- later session compaction

This is a draft schema for the spike, not a production data model.

## Design Goals

1. Keep the schema easy to understand and easy to run locally.
2. Make session restore straightforward.
3. Store enough structure to explain how the agent works.
4. Leave room for later compaction and memory features without over-designing the first pass.

## Core Tables

### `sessions`

One row per user conversation session.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID or app-generated session id |
| `title` | `TEXT` | Human-readable label for the session |
| `selected_provider` | `TEXT NOT NULL` | Example: `openai`, `gemini` |
| `selected_model` | `TEXT NOT NULL` | Example: `gpt-4.1-nano`, `gemini-2.5-flash` |
| `workflow_status` | `TEXT NOT NULL DEFAULT 'active'` | Example: `active`, `complete`, `paused` |
| `summary` | `TEXT` | Optional compacted session summary |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |
| `updated_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- It is the root object for session restore.
- It stores the currently selected provider/model.
- It gives us a home for high-level workflow state.

### `messages`

One row per user or assistant message.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID |
| `session_id` | `TEXT NOT NULL` | FK to `sessions.id` |
| `role` | `TEXT NOT NULL` | `user`, `assistant`, optionally `system` later |
| `content` | `TEXT NOT NULL` | Raw message content |
| `sequence` | `INTEGER NOT NULL` | Ordered within one session |
| `compacted` | `INTEGER NOT NULL DEFAULT 0` | SQLite boolean flag |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- It stores the conversational history that gets replayed into the model.
- `sequence` makes restore and compaction ordering simple.
- `compacted` lets us preserve original rows while also summarizing older history.

### `model_calls`

One row per model request/response pair.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID |
| `session_id` | `TEXT NOT NULL` | FK to `sessions.id` |
| `assistant_message_id` | `TEXT` | FK to `messages.id` for the assistant reply |
| `provider` | `TEXT NOT NULL` | Example: `openai`, `gemini` |
| `model` | `TEXT NOT NULL` | Exact model id used |
| `input_tokens` | `INTEGER` | Provider-reported usage |
| `output_tokens` | `INTEGER` | Provider-reported usage |
| `total_tokens` | `INTEGER` | Provider-reported usage |
| `reasoning_tokens` | `INTEGER` | Optional provider field |
| `cached_input_tokens` | `INTEGER` | Optional provider field |
| `finish_reason` | `TEXT` | Optional provider finish reason |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- Usage belongs to a model call, not to a message in the abstract.
- This table makes token tracking and future cost reporting straightforward.
- It gives us a clean place to compare providers/models later.

### `tasks`

One row per workflow task created by the agent.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID |
| `session_id` | `TEXT NOT NULL` | FK to `sessions.id` |
| `title` | `TEXT NOT NULL` | Short task title |
| `description` | `TEXT` | Optional task detail |
| `status` | `TEXT NOT NULL DEFAULT 'todo'` | Example: `todo`, `in_progress`, `done` |
| `sort_order` | `INTEGER NOT NULL` | Display order |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |
| `updated_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- The spike needs workflow planning, not just chat.
- Tasks are the visible state of the workflow.
- This is also the first object our MCP tools will manipulate.

### `tool_calls`

One row per MCP tool invocation.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID |
| `session_id` | `TEXT NOT NULL` | FK to `sessions.id` |
| `tool_name` | `TEXT NOT NULL` | Example: `createTask` |
| `input_json` | `TEXT NOT NULL` | JSON string |
| `output_json` | `TEXT` | JSON string |
| `status` | `TEXT NOT NULL` | Example: `success`, `error` |
| `error_message` | `TEXT` | Optional error detail |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- Tool observability is part of the project requirements.
- Keeping tool calls separate makes the debug story much clearer than burying them inside messages.

### `memories`

One row per explicit saved memory.

| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | UUID |
| `key` | `TEXT NOT NULL` | Example: `preferred_language` |
| `value` | `TEXT NOT NULL` | Example: `TypeScript` |
| `status` | `TEXT NOT NULL DEFAULT 'proposed'` | `proposed`, `approved`, `rejected` |
| `source_session_id` | `TEXT` | FK to `sessions.id` |
| `created_at` | `TEXT NOT NULL` | ISO timestamp |
| `updated_at` | `TEXT NOT NULL` | ISO timestamp |

Why this exists:

- Memory must be stored separately from chat history.
- The project explicitly wants a visible, explicit memory flow.

## Relationships

- `sessions` -> `messages`
- `sessions` -> `model_calls`
- `sessions` -> `tasks`
- `sessions` -> `tool_calls`
- `sessions` -> `memories` via `source_session_id`
- `messages` -> `model_calls` through `assistant_message_id`

## Notes For Implementation

- Timestamps can be stored as ISO strings for simplicity in the spike.
- Foreign keys should be enabled in SQLite.
- JSON payloads can be stored as `TEXT` initially.
- We do not need a separate `users` table for this spike.
- We do not need a full event-sourcing model for this spike.

## Suggested Migration Order

1. Create `sessions`
2. Create `messages`
3. Create `model_calls`
4. Create `tasks`
5. Create `tool_calls`
6. Create `memories`

## Not In v1

These can wait until later:

- separate session summaries table
- multiple memory scopes
- tool call to task linkage
- soft delete support
- cost calculation fields
- attachments or files
- audit actor fields

## Summary

This schema is intentionally small but complete enough for the spike.

It lets us persist:

- what session exists
- what was said
- which model was used
- how many tokens were consumed
- what tasks were created
- what tools were called
- what memory was proposed or approved

That gives us a strong base for Day 2 session persistence and the later MCP workflow features.
