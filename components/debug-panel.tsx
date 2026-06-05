"use client";

import { useState, type ReactNode } from "react";
import type { DebugRunEvent, Provider, TokenUsage, ToolCallRecord, WorkflowTask } from "@/lib/types";

type PromptPhaseFilter = "initial" | "final";
const sessionSummaryPreviewLength = 220;

type DebugPanelProps = {
  beforeContent?: ReactNode;
  afterContent?: ReactNode;
  sessionId: string | null;
  provider: Provider;
  model: string;
  workspacePath: string;
  sessionSummary: string | null;
  lastUsage: TokenUsage | null;
  totalUsage: TokenUsage;
  tasks: WorkflowTask[];
  toolCalls: ToolCallRecord[];
  runEvents: DebugRunEvent[];
  onChooseWorkspaceFolder: () => void;
};

export function DebugPanel({
  beforeContent,
  afterContent,
  sessionId,
  provider,
  model,
  workspacePath,
  sessionSummary,
  lastUsage,
  totalUsage,
  tasks,
  toolCalls,
  runEvents,
  onChooseWorkspaceFolder
}: DebugPanelProps) {
  const workspaceName = getWorkspaceName(workspacePath);
  const [promptPhase, setPromptPhase] = useState<PromptPhaseFilter>("initial");
  const latestPromptSnapshot = getPromptSnapshot(runEvents, promptPhase) ?? getPromptSnapshot(runEvents, "final");
  const [isPromptOpen, setIsPromptOpen] = useState(false);
  const [isSummaryExpanded, setIsSummaryExpanded] = useState(false);
  const hasLongSummary = (sessionSummary?.length ?? 0) > sessionSummaryPreviewLength;
  const visibleSummary =
    sessionSummary && !isSummaryExpanded && hasLongSummary
      ? `${sessionSummary.slice(0, sessionSummaryPreviewLength).trimEnd()}...`
      : sessionSummary;

  return (
    <aside className="side-panel" aria-label="Prototype status">
      <div className="side-panel-scroll">
        {beforeContent ? <div className="side-panel-priority">{beforeContent}</div> : null}

        <section className="side-card">
          <h2>Current Session</h2>
          <p>
            <strong>ID:</strong> {sessionId ?? "Loading..."}
          </p>
          <p>
            <strong>Model:</strong> {provider} / {model}
          </p>
          <div className="session-label-row">
            <button className="session-chip-button" type="button" onClick={onChooseWorkspaceFolder}>
              Workspace
            </button>
            {latestPromptSnapshot ? (
              <button
                className={`session-chip-button ${isPromptOpen ? "session-chip-button-active" : ""}`}
                type="button"
                onClick={() => setIsPromptOpen((current) => !current)}
              >
                Prompt
              </button>
            ) : null}
          </div>
          <p className="workspace-current">{workspaceName}</p>
          {sessionSummary ? (
            <div className="session-summary-block">
              <p className="session-summary-copy">
                <strong>Summary:</strong> {visibleSummary}
              </p>
              {hasLongSummary ? (
                <button
                  className="session-summary-toggle"
                  type="button"
                  onClick={() => setIsSummaryExpanded((current) => !current)}
                >
                  {isSummaryExpanded ? "Hide" : "Read more"}
                </button>
              ) : null}
            </div>
          ) : null}
          {latestPromptSnapshot ? (
            <div className="session-prompt-details">
              {isPromptOpen ? (
                <div className="session-prompt-body">
                  <div className="session-prompt-phase-row">
                    <button
                      className={`session-prompt-phase-button ${promptPhase === "initial" ? "session-prompt-phase-button-active" : ""}`}
                      type="button"
                      onClick={() => setPromptPhase("initial")}
                    >
                      Initial
                    </button>
                    <button
                      className={`session-prompt-phase-button ${promptPhase === "final" ? "session-prompt-phase-button-active" : ""}`}
                      type="button"
                      onClick={() => setPromptPhase("final")}
                    >
                      Final
                    </button>
                  </div>
                  <div className="session-prompt-block">
                    <strong>System</strong>
                    <pre>{latestPromptSnapshot.systemPrompt}</pre>
                  </div>
                  <div className="session-prompt-block">
                    <strong>Messages</strong>
                    <pre>{formatPromptMessages(latestPromptSnapshot.messages)}</pre>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="usage-grid session-usage-grid">
            <div>
              <span>Last input</span>
              <strong>{formatTokenCount(lastUsage?.inputTokens)}</strong>
            </div>
            <div>
              <span>Last output</span>
              <strong>{formatTokenCount(lastUsage?.outputTokens)}</strong>
            </div>
            <div>
              <span>Last total</span>
              <strong>{formatTokenCount(lastUsage?.totalTokens)}</strong>
            </div>
            <div>
              <span>Total usage</span>
              <strong>{formatTokenCount(totalUsage.totalTokens)}</strong>
            </div>
            <div>
              <span>Last cost</span>
              <strong>{formatUsd(lastUsage ? lastUsage.estimatedCostUsd : undefined)}</strong>
            </div>
            <div>
              <span>Total cost</span>
              <strong>{formatUsd(totalUsage.estimatedCostUsd)}</strong>
            </div>
          </div>
        </section>

        <section className="side-card">
          <h2>Workflow Tasks</h2>
          <div className="task-list">
            {tasks.length === 0 ? (
              <p>No tasks created yet. Ask for a concrete workflow plan and the agent can save steps here.</p>
            ) : (
              tasks.map((task) => (
                <details key={task.id} className="task-item">
                  <summary className="task-summary">
                    <span className={`task-status task-status-${task.status}`}>
                      {formatTaskStatus(task.status)}
                    </span>
                    <strong>{task.title}</strong>
                  </summary>
                  <div className="task-details">
                    <code>{task.id}</code>
                    {task.description ? <p>{task.description}</p> : null}
                    {task.dependsOnTaskIds.length > 0 ? (
                      <p>
                        <strong>Depends on:</strong> {task.dependsOnTaskIds.join(", ")}
                      </p>
                    ) : null}
                    {task.acceptanceCriteria.length > 0 ? (
                      <ul className="task-mini-list">
                        {task.acceptanceCriteria.map((criterion) => (
                          <li key={criterion}>{criterion}</li>
                        ))}
                      </ul>
                    ) : null}
                    {task.blockedReason ? (
                      <p>
                        <strong>Blocked:</strong> {task.blockedReason}
                      </p>
                    ) : null}
                    {task.executionNotes ? <p>{task.executionNotes}</p> : null}
                    {task.verificationResult ? (
                      <p>
                        <strong>Verified:</strong> {task.verificationResult}
                      </p>
                    ) : null}
                  </div>
                </details>
              ))
            )}
          </div>
        </section>

        <section className="side-card">
          <h2>Tool Log</h2>
          <div className="tool-log">
            {toolCalls.length === 0 ? (
              <p>No tool calls yet.</p>
            ) : (
              toolCalls.slice(0, 5).map((call) => (
                <article key={call.id} className="tool-call-item">
                  <div>
                    <strong>{call.toolName}</strong>
                    <span>{call.status}</span>
                  </div>
                  <code>{call.inputJson}</code>
                </article>
              ))
            )}
          </div>
        </section>
      </div>

      {afterContent ? <div className="side-panel-footer">{afterContent}</div> : null}
    </aside>
  );
}

function getWorkspaceName(workspacePath: string) {
  const normalized = workspacePath.trim().replace(/[\\/]+$/, "");

  if (!normalized) {
    return "Not set";
  }

  const segments = normalized.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) ?? normalized;
}

function formatTokenCount(value?: number) {
  return typeof value === "number" ? value.toLocaleString() : "-";
}

function formatUsd(value?: number) {
  if (typeof value !== "number") {
    return "-";
  }

  if (value === 0) {
    return "$0.0000";
  }

  return `$${value.toFixed(value < 0.01 ? 5 : 4)}`;
}

function formatTaskStatus(status: WorkflowTask["status"]) {
  if (status === "in_progress") {
    return "progress";
  }

  return status;
}

function getPromptSnapshot(runEvents: DebugRunEvent[], phase: PromptPhaseFilter) {
  for (const event of runEvents) {
    if (event.eventType !== "prompt_assembled" || !event.payloadJson) {
      continue;
    }

    try {
      const payload = JSON.parse(event.payloadJson) as Record<string, unknown>;
      const eventPhase = typeof payload.phase === "string" ? payload.phase : null;

      if (
        (phase === "initial" && eventPhase !== "initial") ||
        (phase === "final" && eventPhase !== "final_answer_pass")
      ) {
        continue;
      }

      const systemPrompt = typeof payload.systemPrompt === "string" ? payload.systemPrompt : "No system prompt recorded.";
      const messages = Array.isArray(payload.messages) ? payload.messages : [];

      return {
        systemPrompt,
        messages
      };
    } catch {
      continue;
    }
  }

  return null;
}

function formatPromptMessages(messages: unknown[]) {
  return JSON.stringify(messages, null, 2);
}
