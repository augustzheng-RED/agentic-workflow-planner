# Agentic Workflow Planner

Agentic Workflow Planner is a local Next.js prototype for exploring workflow-oriented agent behavior: provider switching, persistent sessions, project memory, workspace inspection, and approval-gated file edits.

The project is intentionally built as a spike. It favors visible workflows, inspectable state, and fast iteration over production hardening.

## Current Capabilities

- Chat UI with OpenAI and Gemini model selection.
- SQLite-backed sessions, messages, tasks, tool calls, run events, usage, and project memory.
- Workflow agent mode for task planning, file inspection, workspace search, and final answer synthesis.
- Read-only by default workspace editing flow with `proposeReplaceInFile` and explicit user approval before applying edits.
- Optional edit-enabled mode for small exact replacements with post-edit verification.
- Project-level hot memory and session compaction for longer-running conversations.
- Local dashboard for inspecting sessions, messages, tasks, tool logs, prompts, memory, and run events.
- Roku-focused workspace helpers for SceneGraph component lookup, packaging, runtime assets, and preview/development flows.
- Demo pages for the phase 2 architecture, memory model, MCP workflow tools, and SQLite schema.

## Run Locally

Install dependencies:

```bash
npm install
```

Create `.env` from `.env.example` and add at least one provider key:

```bash
OPENAI_API_KEY=
GOOGLE_GENERATIVE_AI_API_KEY=
```

Start the dev server:

```bash
npm run dev
```

Then open `http://localhost:3000`.

## Useful Commands

```bash
npm run dev
npm run build
npm run start
npx tsc --noEmit
```

`npm run lint` is defined in `package.json`, but this app is currently easiest to verify with TypeScript because it does not have a dedicated test suite yet.

## Useful Pages

- `/`: main workflow chat interface.
- `/dashboard`: local session, run, tool, memory, and prompt inspection.
- `/roku-preview`: local Roku preview/development surface.
- `/demo-ppt`: phase 2 demo deck.

## Project Map

- `app/`: Next.js routes, API handlers, dashboard, demos, and primary UI.
- `components/`: reusable UI components for chat, session rail, debug panels, message rendering, and Roku development.
- `lib/db.ts` and `lib/db/`: SQLite access, schema setup, mappers, and persistence helpers.
- `lib/workflow-core.ts`: local workspace tools such as file listing, file reading, exact replacement, and edit proposals.
- `lib/workflow-tools.ts`: AI SDK tool wrappers for the workflow agent.
- `lib/mcp-workflow-tools.ts` and `mcp/workflow-server.ts`: MCP-facing workflow tool integration.
- `lib/project-memory-consolidation.ts` and `lib/session-compaction.ts`: memory consolidation and long-session summarization.
- `lib/roku/`: Roku workspace, packaging, component resolution, runtime asset, and session helpers.
- `prompts/`: workflow, plain chat, and final answer system prompts.
- `draft/`: design notes, memory architecture notes, and test planning artifacts.
- `data/`: local SQLite databases and generated Roku packages.

## Editing Model

Workspace edits are deliberately conservative:

- Sessions start in read-only mode.
- In read-only mode, the workflow agent can inspect files and create an exact edit proposal with `proposeReplaceInFile`.
- The UI then asks for approval before applying the proposed edit.
- Approved edits run through `replaceInFile`, which requires one exact match and verifies the file afterward.
- "Yes, do not ask next time" switches the session to edit-enabled mode.

This keeps the agent useful for implementation work while preserving an approval checkpoint before local files are changed.

## Local Data

The app stores local state in SQLite at:

```text
data/agentic-workflow.db
```

Generated Roku packages are written under:

```text
data/roku-packages/
```

These files are local development artifacts. Avoid committing database files, generated packages, or secret-bearing `.env` files.
