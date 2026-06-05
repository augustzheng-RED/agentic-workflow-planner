# Memory Write Rules v1

## Goal

Define how memory is written without letting the model directly mutate durable state.

The rule is:

`LLM proposes, rules decide, app writes.`

This document covers:

- session summary
- user profile memory
- project hot memory
- project cold memory

Implementation note:

- This is the target write model, not the immediate v1 implementation checklist.
- Current v1 should keep session compaction and existing project memory behavior.
- Candidate tables, automatic user profile persistence, and a full rule engine are deferred until we have enough product signal.

## Implementation Status

Last updated: 2026-05-29

### Complete in current v1

- Session summary writes are implemented through the summary path.
- Session summary writes are bounded by max length and generated from existing summary plus selected source messages.
- Project hot memory consolidation exists and writes `projects.hot_memory`.
- `projects.project_user_memory` remains a legacy column but is now treated as project-scoped conventions.
- Cold memory archival exists through `session_search` entries for run summaries and session summaries.
- Cold memory retrieval exists for project chats when history cues are detected.

### Deferred

- Candidate JSON extraction.
- `memory_candidates` persistence.
- `pending` / `accepted` / `rejected` state machine.
- Automatic user profile persistence.
- Automatic promotion from session summary into project hot memory by deterministic rule engine.
- Debug/dashboard candidate review UI.

## Write Pipeline

Every memory write should pass through one of two paths.

### Path A: Summary Write

Used for session summary.

Flow:

1. app selects the source messages
2. LLM rewrites the rolling summary
3. app validates length and non-empty output
4. app stores the result

This path is allowed because session summary is explicitly a lossy compression artifact.

### Path B: Candidate Write

Used for user profile memory and project hot memory.

Status:

- target architecture
- not required for immediate v1

Flow:

1. app provides recent conversation, current memory, and optional session summary
2. LLM returns structured candidate JSON
3. rule engine validates each candidate
4. candidates become `pending`, `accepted`, or `rejected`
5. only accepted candidates update durable memory

The LLM never directly writes durable user or project memory.

## Candidate JSON Shape

The LLM should return this shape:

```json
{
  "userProfileCandidates": [
    {
      "kind": "communication_preference",
      "value": "Prefers concise answers with concrete file references.",
      "confidence": 0.9,
      "evidence": "User asked to keep final answers concise and file-specific.",
      "scope": "global"
    }
  ],
  "projectHotMemoryCandidates": [
    {
      "kind": "project_decision",
      "value": "Use sessions.summary plus messages.compacted for v1 session compaction.",
      "confidence": 0.93,
      "evidence": "User approved this design after discussing session_compactions.",
      "scope": "project"
    }
  ]
}
```

Allowed `userProfileCandidates.kind` values:

- `name`
- `role`
- `timezone`
- `communication_preference`
- `format_preference`
- `workflow_habit`
- `technical_skill`
- `pet_peeve`

Allowed `projectHotMemoryCandidates.kind` values:

- `architecture`
- `tech_stack`
- `project_decision`
- `long_running_constraint`
- `workflow_convention`
- `domain_fact`
- `open_commitment`

Candidates with any unknown kind should be rejected.

## User Profile Rules

User profile memory stores durable collaboration preferences and user facts.

### Accept When

Accept a user profile candidate only when all are true:

- it is about the user, not the project
- it will likely apply across multiple sessions
- it helps the assistant communicate or collaborate better
- confidence is at least `0.9`
- evidence is concrete and tied to the conversation
- it is not sensitive or irrelevant personal data

### Strong Accept

A candidate can be accepted immediately if the user explicitly states it as a preference or fact.

Examples:

- "Call me Alex."
- "I prefer concise summaries."
- "Assume I know TypeScript."
- "I hate vague implementation advice."
- "My timezone is America/Toronto."

### Pending First

Put the candidate in `pending` when it is inferred rather than explicit.

Examples:

- user repeatedly asks for SQL examples
- user repeatedly asks for exact file references
- user consistently rejects high-level answers

Promotion from pending to accepted requires either:

- two independent pieces of evidence
- one explicit confirmation from the user

### Reject When

Reject when any are true:

- it is project-specific
- it is based on one emotional moment
- it describes a temporary task preference
- it contains sensitive information with no collaboration value
- it conflicts with a newer explicit user request
- confidence is below `0.9`

## Project Hot Memory Rules

Project hot memory stores durable facts that should be known by default inside a project.

### Accept When

Accept a project hot memory candidate only when all are true:

- the session is attached to a project
- it is about the project, not the user globally
- it is likely to matter in future project chats
- confidence is at least `0.85`
- evidence is concrete and tied to the conversation
- it does not conflict with current code or project settings

### Strong Accept

A candidate can be accepted immediately when the user explicitly approves a durable project decision.

Examples:

- "Use SQLite for prototype persistence."
- "Do not add session_compactions in v1."
- "Use project hot memory only for stable project facts."
- "The dashboard is the main place to inspect memory state."

### Pending First

Put the candidate in `pending` when it is plausible but not clearly durable.

Examples:

- a design direction discussed once but not approved
- a pattern observed in one implementation pass
- a likely project convention inferred from code

Promotion from pending to accepted requires either:

- explicit user confirmation
- repeated evidence from later project work
- verification against code or configuration

### Reject When

Reject when any are true:

- it is a user collaboration preference
- it belongs only to the current session
- it is a temporary debugging detail
- it is a guess without evidence
- it conflicts with current code
- confidence is below `0.85`

## Session Summary Rules

Session summary can be written directly by the LLM through the summary path.

### Include

The summary should include:

- current session goal
- important local decisions
- unresolved local follow-ups
- current constraints
- key files, modules, or concepts discussed in this session
- compact rationale for decisions

### Exclude

The summary should exclude:

- permanent user preferences already stored in user profile memory
- stable project facts already stored in hot memory
- verbose tool output
- old messages that no longer affect the session
- cold memory evidence unless it became locally relevant

### Validation

Before writing:

- summary must be non-empty
- summary must stay under configured max length
- summary must be generated only from existing summary plus selected source messages

## Cold Memory Rules

Cold memory is mostly archival and retrieval-oriented.

### Write Sources

Cold memory can be created from:

- run summaries
- session summaries
- explicit saved memory events
- completed design discussions

### Retrieval

Cold memory should be retrieved when the request includes historical cues.

Examples:

- "previous"
- "earlier"
- "last time"
- "continue"
- "resume"
- "remember"
- "why did we decide"
- "what was the plan"

### Use Rules

When cold memory is retrieved:

- treat it as historical evidence
- verify it against recent messages, hot memory, and current code
- do not promote it automatically into hot memory
- do not repeat it if hot memory already contains the same fact

## Conflict Rules

When memories conflict:

1. current user request wins
2. recent raw messages win
3. session summary wins for current-session local state
4. user profile wins for communication style
5. project hot memory wins for stable project facts
6. cold memory is evidence and may be stale

## Candidate State Machine

Recommended states:

- `pending`
- `accepted`
- `rejected`

Optional metadata:

- `kind`
- `value`
- `scope`
- `confidence`
- `evidence`
- `source_session_id`
- `source_run_id`
- `first_seen_at`
- `last_seen_at`
- `seen_count`
- `rejection_reason`

## Minimal Storage Recommendation

For the eventual candidate-write implementation, use a candidate table plus accepted memory fields.

Candidate table:

- `memory_candidates`

Suggested columns:

- `id`
- `scope_type`
- `scope_id`
- `target_layer`
- `kind`
- `value`
- `normalized_key`
- `confidence`
- `evidence`
- `status`
- `source_session_id`
- `source_run_id`
- `seen_count`
- `created_at`
- `updated_at`

Accepted memory:

- user profile memory should eventually live outside project rows
- project hot memory can continue using `projects.hot_memory`
- project user preference content should migrate out of `projects.project_user_memory` once user profile memory exists

## Suggested v1 Rollout

1. Keep existing session summary compaction.
2. Keep project hot memory updates conservative.
3. Keep cold memory retrieval project-scoped and trigger-based.
4. Treat user profile memory as a documented future layer.
5. Do not add `memory_candidates` yet.
6. Do not auto-write user profile memory yet.

## Future Candidate Experiment

When we are ready to evaluate automatic memory extraction, start with an observation-only experiment:

1. ask the LLM for candidates after successful assistant persistence
2. show candidates in debug/dashboard only
3. do not write accepted memory automatically
4. compare candidate quality over real sessions
5. add persistence only after the candidate quality is consistently useful

## Design Notes

The important boundary is control.

The LLM is good at spotting candidate meaning in natural language. The app should still own:

- allowed memory kinds
- thresholds
- scope assignment
- conflict handling
- final persistence

That keeps memory useful without letting the system slowly turn every interesting sentence into a permanent belief.
