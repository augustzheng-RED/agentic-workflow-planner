# Memory Framework Map

## Core Shape

```mermaid
flowchart TD
  User["User"]
  Chat["Chat / Session"]
  Project["Project"]

  User --> Chat
  Chat --> Messages["messages"]
  Chat --> SessionSummary["sessions.summary"]
  Messages --> Compacted["messages.compacted"]

  Chat -- optional project_id --> Project
  Project --> HotMemory["projects.hot_memory"]
  Project --> ProjectConventions["projects.project_user_memory\n(project-scoped conventions)"]
  Project --> ColdMemory["session_search\n(project cold memory)"]
```

## Context Assembly

```mermaid
flowchart LR
  Current["Current user request"]
  Raw["Recent raw messages\n(compacted = 0)"]
  Summary["Session summary\n(sessions.summary)"]
  ProjectContext["Project context\n(if attached)"]
  Hot["Project hot memory\n(projects.hot_memory)"]
  Conventions["Project conventions\n(project_user_memory)"]
  Cold["Cold memory hits\n(session_search, trigger-based)"]
  Prompt["Prompt sent to model"]

  Current --> Prompt
  Raw --> Prompt
  Summary --> Prompt
  ProjectContext --> Prompt
  Hot --> Prompt
  Conventions --> Prompt
  Cold --> Prompt
```

Default priority:

`current request > recent raw messages > session summary > project hot memory > cold memory`

Future priority when user profile memory exists:

`current request > recent raw messages > session summary > user profile > project hot memory > cold memory`

## Standalone Chat

```mermaid
flowchart TD
  Standalone["Standalone chat"]
  Standalone --> Messages["messages"]
  Standalone --> Summary["sessions.summary"]
  Messages --> Raw["recent raw messages"]
  Messages --> Old["older compacted messages"]
  Old --> Summary

  Summary --> Prompt["Prompt"]
  Raw --> Prompt
```

Standalone chat uses:

- `sessions.summary`
- recent raw `messages`

Standalone chat does not use:

- project hot memory
- project cold memory

## Project Chat

```mermaid
flowchart TD
  ProjectChat["Project chat"]
  ProjectChat --> Messages["messages"]
  ProjectChat --> SessionSummary["sessions.summary"]
  ProjectChat --> Project["project"]

  Project --> Hot["projects.hot_memory"]
  Project --> Conventions["projects.project_user_memory"]
  Project --> Search["session_search"]

  Search --> Cold["cold memory hits\nonly when triggered"]

  SessionSummary --> Prompt["Prompt"]
  Messages --> Raw["recent raw messages"]
  Raw --> Prompt
  Hot --> Prompt
  Conventions --> Prompt
  Cold --> Prompt
```

Project chat uses:

- session-local memory
- project-level hot memory
- project-scoped conventions
- cold memory when the request asks for history

## Memory Layers

| Layer | Scope | Storage | Default Use | Purpose |
| --- | --- | --- | --- | --- |
| Recent raw messages | Session | `messages` where `compacted = 0` | Always | Exact latest context |
| Session summary | Session | `sessions.summary` | Always if present | Compact older chat history |
| Project hot memory | Project | `projects.hot_memory` | Project chats | Stable project facts |
| Project conventions | Project | `projects.project_user_memory` | Project chats | Project-scoped collaboration rules |
| Cold memory | Project | `session_search` | Triggered only | Historical evidence |
| User profile memory | User | Not implemented in v1 | Future | Global user preferences |

## Write Flow

```mermaid
flowchart TD
  NewTurn["Completed assistant turn"]
  Persist["Persist messages/runs/tool logs"]
  CompactCheck["Check session compaction"]
  SessionSummary["Update sessions.summary\nif raw messages > threshold"]
  ProjectAttached{"Project attached?"}
  HotUpdate["Consolidate project hot memory"]
  ColdArchive["Archive run/session summary\ninto session_search"]

  NewTurn --> Persist
  Persist --> CompactCheck
  CompactCheck --> SessionSummary
  Persist --> ProjectAttached
  ProjectAttached -- yes --> HotUpdate
  ProjectAttached -- yes --> ColdArchive
  ProjectAttached -- no --> Done["Done"]
  HotUpdate --> Done
  ColdArchive --> Done
```

## Read Flow

```mermaid
flowchart TD
  Request["User sends request"]
  LoadSession["Load session payload"]
  BuildRaw["Take recent uncompacted messages"]
  AddSummary["Add sessions.summary if present"]
  HasProject{"Session has project_id?"}
  AddProject["Add project hot memory\nand conventions"]
  HistoryCue{"History cue?\ncontinue / previous / remember"}
  RetrieveCold["Retrieve session_search hits"]
  Send["Send prompt to model"]

  Request --> LoadSession
  LoadSession --> BuildRaw
  LoadSession --> AddSummary
  LoadSession --> HasProject
  HasProject -- yes --> AddProject
  HasProject -- yes --> HistoryCue
  HistoryCue -- yes --> RetrieveCold
  HasProject -- no --> Send
  BuildRaw --> Send
  AddSummary --> Send
  AddProject --> Send
  RetrieveCold --> Send
```

## V1 Boundary

Implemented:

- session compaction
- project hot memory
- project-scoped conventions
- project cold memory
- project isolation
- delete lifecycle for chat/project memory

Deferred:

- global user profile memory
- `memory_candidates`
- candidate review UI
- `session_compactions`
- compaction audit history

## One-Line Model

Standalone chat remembers itself.

Project chat remembers itself plus the project.

Cold memory only speaks when history is asked for.
