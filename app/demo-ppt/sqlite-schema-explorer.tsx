"use client";

import { useState } from "react";

type SchemaKey =
  | "projects"
  | "sessions"
  | "runs"
  | "run_events"
  | "messages"
  | "tasks"
  | "tool_calls"
  | "model_calls"
  | "session_search";

const schemaModels: Array<{
  key: SchemaKey;
  label: string;
  summary: string;
  role: string;
  fields: Array<[string, string]>;
  relations: string[];
}> = [
  {
    key: "projects",
    label: "projects",
    summary: "Workspace + project memory scope",
    role: "Groups sessions under a durable workspace and stores hot memory that should survive across runs.",
    fields: [
      ["id", "proj_roku_demo"],
      ["name", "Roku Channel Redesign"],
      ["workspace_path", "/path/to/roku-channel"],
      ["description", "Shared workspace for Roku preview fixes and UI polish."],
      ["hot_memory", "Home grid uses 5 columns; brand accent is #23a77d."],
      ["project_user_memory", "Keep SceneGraph component names stable when editing XML."],
      ["default_provider / default_model", "openai / gpt-4o"],
      ["created_at / updated_at", "2026-06-02T18:14:35Z"]
    ],
    relations: ["sessions.project_id references projects.id", "session_search.project_id references projects.id"]
  },
  {
    key: "sessions",
    label: "sessions",
    summary: "Current chat state and active workspace",
    role: "Keeps the user-facing chat container alive: provider/model, workspace, edit mode, compacted summary, and active run pointer.",
    fields: [
      ["id", "sess_demo_042"],
      ["project_id", "proj_roku_demo"],
      ["title", "Fix Roku focus border and preview it"],
      ["selected_provider / selected_model", "openai / gpt-4o-mini"],
      ["workspace_path", "/path/to/roku-channel"],
      ["edit_mode", "edit_enabled"],
      ["workflow_status", "active"],
      ["summary", "User is improving Roku preview and focus styling."],
      ["active_run_id", "run_20260602_focus_fix"],
      ["total_estimated_cost_usd", "$0.0184"],
      ["created_at / updated_at", "2026-06-02T18:19:44Z / 2026-06-02T18:22:10Z"]
    ],
    relations: ["Belongs to projects through project_id", "Parent for runs, messages, tasks, tool_calls, model_calls"]
  },
  {
    key: "runs",
    label: "runs",
    summary: "One user turn execution envelope",
    role: "Tracks a single submitted request from start to completion, including provider/model, failure stage, and parent run linkage.",
    fields: [
      ["id", "run_20260602_focus_fix"],
      ["session_id", "sess_demo_042"],
      ["parent_run_id", "null"],
      ["trigger_message_id", "msg_user_018"],
      ["trigger_user_content", "Fix the Roku focus border and preview it."],
      ["original_user_content", "Fix the Roku focus border and preview it."],
      ["status", "completed"],
      ["failure_stage / error_message", "null / null"],
      ["provider / model", "openai / gpt-4o-mini"],
      ["created_at / updated_at", "2026-06-02T18:20:58Z / 2026-06-02T18:22:10Z"],
      ["completed_at", "2026-06-02T18:22:10Z"]
    ],
    relations: ["sessions.active_run_id points at the current run", "run_events, tasks, tool_calls, model_calls can attach to run_id"]
  },
  {
    key: "run_events",
    label: "run_events",
    summary: "Structured run events (display log / debug)",
    role: "Stores lightweight execution events for progress display, debug traces, and replay without parsing chat text.",
    fields: [
      ["id", "evt_tool_start_001"],
      ["run_id", "run_20260602_focus_fix"],
      ["session_id", "sess_demo_042"],
      ["event_type", "tool_call_started"],
      ["payload_json", "{\"tool\":\"readFile\",\"path\":\"components/HomeScene.xml\"}"],
      ["created_at", "2026-06-02T18:21:02Z"]
    ],
    relations: ["run_id references runs.id", "session_id references sessions.id"]
  },
  {
    key: "messages",
    label: "messages",
    summary: "Raw chat timeline",
    role: "Stores user and assistant messages, screenshots, compaction state, and per-message estimated cost.",
    fields: [
      ["id", "msg_user_018"],
      ["session_id", "sess_demo_042"],
      ["run_id", "run_20260602_focus_fix"],
      ["role", "user"],
      ["content", "Fix the Roku focus border and preview it."],
      ["image_attachment_json", "{\"source\":\"roku_screenshot\",\"mimeType\":\"image/png\",\"width\":1280,\"height\":720}"],
      ["sequence", "18"],
      ["compacted", "0"],
      ["estimated_cost_usd", "$0.0000"],
      ["created_at", "2026-06-02T18:20:58Z"]
    ],
    relations: ["model_calls.assistant_message_id can reference messages.id", "session compaction marks older rows compacted"]
  },
  {
    key: "tasks",
    label: "tasks (workflow step)",
    summary: "Visible workflow plan",
    role: "Turns the agent's plan into inspectable UI state with ordering, status, dependencies, acceptance criteria, and completion evidence.",
    fields: [
      ["id", "task_focus_border"],
      ["session_id", "sess_demo_042"],
      ["run_id", "run_20260602_focus_fix"],
      ["title", "Update Roku focus border styling"],
      ["description", "Change the focused tile border so previewed navigation is easier to inspect."],
      ["status", "done"],
      ["sort_order", "1"],
      ["depends_on_task_ids", "[]"],
      ["acceptance_criteria", "[\"Preview shows focused tile clearly\"]"],
      ["execution_notes / verification_result", "Edited HomeScene.xml / Screenshot verified"],
      ["blocked_reason", "null"],
      ["created_at / updated_at", "2026-06-02T18:21:03Z / 2026-06-02T18:22:09Z"]
    ],
    relations: ["Created and updated by MCP tools", "Displayed in chat progress and debug dashboard"]
  },
  {
    key: "tool_calls",
    label: "tool_calls",
    summary: "MCP input/output audit log",
    role: "Records every tool invocation with JSON input, JSON output, status, and error message when execution fails.",
    fields: [
      ["id", "tool_003"],
      ["session_id", "sess_demo_042"],
      ["run_id", "run_20260602_focus_fix"],
      ["sequence", "3 (rowid-backed display order)"],
      ["tool_name", "replaceInFile"],
      ["input_json", "{\"path\":\"components/HomeScene.xml\",\"oldText\":\"borderWidth=\\\"2\\\"\"}"],
      ["output_json", "{\"changed\":true,\"path\":\"components/HomeScene.xml\"}"],
      ["status", "success"],
      ["error_message", "null"],
      ["created_at", "2026-06-02T18:21:24Z"]
    ],
    relations: ["Written by workflow-core wrappers", "Used by debug panel to show tool evidence"]
  },
  {
    key: "model_calls",
    label: "model_calls",
    summary: "Token usage and cost tracking",
    role: "Stores provider/model usage per generation so the UI can show token usage, finish reason, and estimated cost.",
    fields: [
      ["id", "model_009"],
      ["session_id", "sess_demo_042"],
      ["run_id", "run_20260602_focus_fix"],
      ["assistant_message_id", "msg_assistant_019"],
      ["provider / model", "openai / gpt-4o-mini"],
      ["input_tokens / output_tokens / total_tokens", "8240 / 912 / 9152"],
      ["reasoning_tokens / cached_input_tokens", "0 / 2048"],
      ["estimated_cost_usd", "$0.0047"],
      ["finish_reason", "stop"],
      ["created_at", "2026-06-02T18:22:10Z"]
    ],
    relations: ["assistant_message_id references messages.id", "sessions.total_estimated_cost_usd aggregates model cost"]
  },
  {
    key: "session_search",
    label: "session_search (cold memory)",
    summary: "Cold memory retrieval index",
    role: "Stores compact summaries and keywords from prior sessions so future turns can retrieve relevant project history.",
    fields: [
      ["id", "mem_roku_preview_001"],
      ["project_id", "proj_roku_demo"],
      ["session_id", "sess_yesterday_017"],
      ["run_id", "run_preview_validation"],
      ["source_type", "run_summary"],
      ["title", "Roku preview validation follow-ups"],
      ["summary", "Packaging worked; focus styling and screenshot validation were still pending."],
      ["keywords_json", "[\"roku\",\"preview\",\"focus\",\"screenshot\"]"],
      ["created_at / updated_at", "2026-06-01T22:08:00Z"]
    ],
    relations: ["project_id scopes retrieval to the active project", "session_id links cold memory back to original conversation"]
  }
];

export function SqliteSchemaExplorer() {
  const [activeKey, setActiveKey] = useState<SchemaKey>("sessions");
  const activeModel = schemaModels.find((model) => model.key === activeKey) ?? schemaModels[0];

  return (
    <div className="deck-sqlite-explorer-shell">
      <div className="deck-sqlite-explorer">
        <div className="deck-schema-grid deck-schema-grid-interactive" aria-label="SQLite data models">
          {schemaModels.map((model) => (
            <button
              key={model.key}
              type="button"
              className={`deck-schema-card deck-schema-button ${activeKey === model.key ? "deck-schema-button-active" : ""}`}
              onClick={() => setActiveKey(model.key)}
              aria-pressed={activeKey === model.key}
            >
              <strong>{model.label}</strong>
              <p>{model.summary}</p>
            </button>
          ))}
        </div>

        <article key={activeModel.key} className="deck-schema-detail">
          <div className="deck-schema-detail-head">
            <span>Example row</span>
            <strong>{activeModel.label}</strong>
            <p>{activeModel.role}</p>
          </div>

          <div className="deck-schema-field-list">
            {activeModel.fields.map(([name, sample]) => (
              <div key={name} className="deck-schema-field">
                <code>{name}</code>
                <span>{sample}</span>
              </div>
            ))}
          </div>

          <div className="deck-schema-relations">
            <span>Relationships</span>
            {activeModel.relations.map((relation) => (
              <p key={relation}>{relation}</p>
            ))}
          </div>
        </article>
      </div>

      <p className="deck-sqlite-score-formula" aria-label="Search score formula">
        <span>Score =</span>
        <strong>Title Score</strong>
        <em>+</em>
        <strong>Summary Score</strong>
        <em>+</em>
        <strong>Keyword Score</strong>
        <em>+</em>
        <strong>Recency Score</strong>
      </p>
    </div>
  );
}
