import Link from "next/link";
import {
  type DebugModelCall,
  deleteSession,
  getDebugSessionView,
  listProjectsWithSessions,
  listRecentSessions
} from "@/lib/db";
import type { DebugRunEvent } from "@/lib/types";
import "@/app/globals.css";

type PageProps = {
  searchParams?: Promise<{
    sessionId?: string;
    projectId?: string;
  }>;
};

async function deleteSessionAction(formData: FormData) {
  "use server";

  const sessionId = formData.get("sessionId");

  if (typeof sessionId === "string" && sessionId.length > 0) {
    deleteSession(sessionId);
  }
}

export default async function DashboardPage({ searchParams }: PageProps) {
  const params = searchParams ? await searchParams : {};
  const sessions = listRecentSessions();
  const projects = listProjectsWithSessions();
  const activeSessionId = params.sessionId ?? sessions[0]?.id ?? null;
  const activeSession = activeSessionId ? getDebugSessionView(activeSessionId) : null;
  const activeProjectId = params.projectId ?? activeSession?.project?.id ?? projects[0]?.id ?? null;
  const activeProject = activeProjectId ? projects.find((project) => project.id === activeProjectId) ?? null : null;
  const totalSavedMemories = projects.reduce((sum, project) => sum + project.savedColdMemory.length, 0);
  const totalProjectSessions = projects.reduce((sum, project) => sum + project.sessions.length, 0);

  return (
    <main className="app-shell app-shell-scrollable">
      <header className="app-header">
        <div>
          <h1 className="app-title">Dashboard</h1>
          <p className="app-subtitle">
            A single place to inspect sessions, project memory, model usage, and the SQLite state behind the prototype.
          </p>
        </div>

        <section className="provider-panel" aria-label="Dashboard navigation">
          <Link href="/" className="debug-link">
            Back to app
          </Link>
          <div className="debug-meta">
            <span>Database file</span>
            <strong>data/agentic-workflow.db</strong>
          </div>
        </section>
      </header>

      <section className="debug-layout debug-dashboard-layout">
        <aside className="debug-page-panel debug-sidebar">
          <section className="debug-card debug-sidebar-intro">
            <span className="debug-kicker">Overview</span>
            <h2>Quick switch</h2>
            <p className="debug-supporting-copy">Pick a project or session, then inspect it on the right.</p>
            <div className="debug-stat-grid debug-stat-grid-compact">
              <MetricCard label="Projects" value={formatCount(projects.length)} note={`${formatCount(totalSavedMemories)} saved memories`} />
              <MetricCard label="Sessions" value={formatCount(sessions.length)} note={`${formatCount(totalProjectSessions)} attached to projects`} />
            </div>
          </section>

          <details open className="debug-foldable">
            <summary className="debug-foldable-summary">
              <div>
                <span className="debug-kicker">Explorer</span>
                <strong>Projects</strong>
              </div>
              <span className="debug-count-pill">{projects.length}</span>
            </summary>

            {projects.length === 0 ? (
              <div className="empty-state">No projects yet. Create one from the main app first.</div>
            ) : (
              <div className="debug-session-list">
                {projects.map((project) => (
                  <Link
                    key={project.id}
                    href={buildDashboardHref({
                      sessionId: activeSessionId,
                      projectId: project.id
                    })}
                    className={`debug-sidebar-list-card ${project.id === activeProjectId ? "debug-session-card-active" : ""}`}
                  >
                    <div className="debug-sidebar-list-title">
                      <strong>{project.name}</strong>
                      <span className="debug-mini-pill">{formatWorkspaceLabel(project.workspacePath)}</span>
                    </div>
                    <span className="debug-sidebar-list-subtitle" title={project.workspacePath}>
                      {project.workspacePath}
                    </span>
                    <div className="debug-sidebar-chip-row">
                      <span className="debug-mini-pill">{project.sessions.length} sessions</span>
                      <span className="debug-mini-pill">{project.savedColdMemory.length} memories</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </details>

          <details open className="debug-foldable">
            <summary className="debug-foldable-summary">
              <div>
                <span className="debug-kicker">Explorer</span>
                <strong>Recent Sessions</strong>
              </div>
              <span className="debug-count-pill">{sessions.length}</span>
            </summary>

            {sessions.length === 0 ? (
              <div className="empty-state">No sessions yet. Send a message from the main app first.</div>
            ) : (
              <div className="debug-session-list">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    className={`debug-session-card ${session.id === activeSessionId ? "debug-session-card-active" : ""}`}
                  >
                    <Link
                      className="debug-sidebar-session-link"
                      href={buildDashboardHref({
                        sessionId: session.id,
                        projectId: activeProjectId
                      })}
                    >
                      <div className="debug-sidebar-list-title">
                        <strong>{session.title ?? "Untitled session"}</strong>
                      </div>
                      <span>{session.selectedProvider} / {session.selectedModel}</span>
                      <div className="debug-sidebar-chip-row">
                        <span className={`debug-mini-pill ${sessionStatusClassName(session.workflowStatus)}`}>
                          {session.workflowStatus}
                        </span>
                        <span className="debug-mini-pill">{formatDateTime(session.updatedAt)}</span>
                      </div>
                    </Link>
                    <form action={deleteSessionAction}>
                      <input type="hidden" name="sessionId" value={session.id} />
                      <button className="icon-danger" type="submit" aria-label={`Delete ${session.title ?? "session"}`}>
                        x
                      </button>
                    </form>
                  </div>
                ))}
              </div>
            )}
          </details>

          <section className="debug-card debug-sidebar-context">
            <span className="debug-kicker">Focus</span>
            <h2>{activeSession?.session.title ?? "No session selected"}</h2>
            <p className="debug-supporting-copy">
              {activeProject
                ? `Scoped to ${activeProject.name}.`
                : "Pick a session to inspect its conversation, execution history, and project memory."}
            </p>
          </section>
        </aside>

        <section className="debug-main">
          {activeSession ? (
            <>
              <section className="chat-panel debug-page-panel debug-hero">
                <div className="debug-hero-copy">
                  <span className="debug-kicker">Selected session</span>
                  <h2>{activeSession.session.title ?? "Untitled session"}</h2>
                  <p className="debug-supporting-copy">
                    {activeSession.session.summary ??
                      "No summary has been saved yet. Use the sections below to inspect messages, tasks, calls, and project memory."}
                  </p>
                </div>

                <div className="debug-pill-row">
                  <span className="debug-status-chip debug-status-chip-neutral">{activeSession.session.selectedProvider}</span>
                  <span className="debug-status-chip debug-status-chip-neutral">{activeSession.session.selectedModel}</span>
                  <span className={`debug-status-chip ${sessionStatusClassName(activeSession.session.workflowStatus)}`}>
                    {activeSession.session.workflowStatus}
                  </span>
                  <span className="debug-status-chip debug-status-chip-neutral">
                    {activeSession.project?.name ?? "No project"}
                  </span>
                </div>

                <div className="debug-stat-grid">
                  <MetricCard
                    label="Messages"
                    value={formatCount(activeSession.messages.length)}
                    note={`Updated ${formatDateTime(activeSession.session.updatedAt)}`}
                  />
                  <MetricCard
                    label="Tasks"
                    value={formatCount(activeSession.tasks.length)}
                    note={`${formatCount(activeSession.toolCalls.length)} tool calls`}
                  />
                  <MetricCard
                    label="Total Tokens"
                    value={formatCount(activeSession.totalUsage.totalTokens)}
                    note={`${formatCurrency(activeSession.totalUsage.estimatedCostUsd)} estimated cost`}
                  />
                  <MetricCard
                    label="Model Calls"
                    value={formatCount(activeSession.modelCalls.length)}
                    note={`${formatCount(activeSession.totalUsage.reasoningTokens)} reasoning tokens`}
                  />
                </div>
              </section>

              <section className="debug-overview-grid">
                <article className="debug-card">
                  <div className="debug-card-head">
                    <span className="debug-kicker">Session</span>
                    <strong>Core metadata</strong>
                  </div>
                  <dl className="debug-detail-grid">
                    <Detail label="ID" value={activeSession.session.id} />
                    <Detail label="Created" value={formatDateTime(activeSession.session.createdAt)} />
                    <Detail label="Updated" value={formatDateTime(activeSession.session.updatedAt)} />
                    <Detail label="Edit mode" value={activeSession.session.editMode} />
                    <Detail label="Active run" value={activeSession.session.activeRunId ?? "None"} />
                    <Detail label="Workspace" value={activeSession.session.workspacePath} />
                  </dl>
                </article>

                <article className="debug-card">
                  <div className="debug-card-head">
                    <span className="debug-kicker">Usage</span>
                    <strong>Token footprint</strong>
                  </div>
                  <dl className="debug-detail-grid">
                    <Detail label="Input" value={formatCount(activeSession.totalUsage.inputTokens)} />
                    <Detail label="Output" value={formatCount(activeSession.totalUsage.outputTokens)} />
                    <Detail label="Reasoning" value={formatCount(activeSession.totalUsage.reasoningTokens)} />
                    <Detail label="Cached input" value={formatCount(activeSession.totalUsage.cachedInputTokens)} />
                    <Detail label="Last call cost" value={formatCurrency(activeSession.lastUsage?.estimatedCostUsd)} />
                    <Detail label="Session cost" value={formatCurrency(activeSession.session.totalEstimatedCostUsd)} />
                  </dl>
                </article>

                <article className="debug-card">
                  <div className="debug-card-head">
                    <span className="debug-kicker">Project</span>
                    <strong>Memory scope</strong>
                  </div>
                  {activeSession.project ? (
                    <dl className="debug-detail-grid">
                      <Detail label="Project" value={activeSession.project.name} />
                      <Detail label="Workspace" value={activeSession.project.workspacePath} />
                      <Detail label="Project sessions" value={formatCount(activeSession.project.sessions.length)} />
                      <Detail label="Saved memories" value={formatCount(activeSession.project.savedColdMemory.length)} />
                      <Detail
                        label="Viewed memory scope"
                        value={activeProject ? activeProject.name : activeSession.project.name}
                      />
                      <Detail label="DB file" value="data/agentic-workflow.db" />
                    </dl>
                  ) : (
                    <p className="debug-supporting-copy">
                      This session is not attached to a project, so project-scoped memory is unavailable.
                    </p>
                  )}
                </article>
              </section>

              <details open className="chat-panel debug-page-panel debug-fold-panel">
                <summary className="debug-foldable-summary debug-foldable-summary-large">
                  <div>
                    <span className="debug-kicker">Memory</span>
                    <strong>Project memory view</strong>
                  </div>
                  <span className="debug-count-pill">
                    {activeProject ? activeProject.savedColdMemory.length : 0}
                  </span>
                </summary>

                {activeProject ? (
                  <div className="debug-foldable-body">
                    <div className="debug-overview-grid">
                      <article className="debug-card">
                        <div className="debug-card-head">
                          <span className="debug-kicker">Hot memory</span>
                          <strong>hot_memory</strong>
                        </div>
                        <p className="debug-prose">{activeProject.hotMemory ?? "Empty"}</p>
                      </article>

                      <article className="debug-card">
                        <div className="debug-card-head">
                          <span className="debug-kicker">Project conventions</span>
                          <strong>project_scoped_conventions</strong>
                        </div>
                        <p className="debug-prose">{activeProject.projectUserMemory ?? "Empty"}</p>
                      </article>
                    </div>

                    {activeProject.savedColdMemory.length === 0 ? (
                      <div className="empty-state">No cold memory has been saved for this project yet.</div>
                    ) : (
                      <div className="debug-detail-list">
                        {activeProject.savedColdMemory.map((entry) => (
                          <details
                            key={`${entry.sessionId}-${entry.runId ?? "session"}-${entry.updatedAt}`}
                            className="debug-detail-card"
                          >
                            <summary className="debug-detail-summary">
                              <div>
                                <strong>{entry.title}</strong>
                                <span>{entry.sessionTitle ?? `session ${entry.sessionId}`}</span>
                              </div>
                              <div className="debug-detail-summary-meta">
                                <span className="debug-status-chip debug-status-chip-neutral">{entry.sourceType}</span>
                                <span>{formatDateTime(entry.updatedAt)}</span>
                              </div>
                            </summary>
                            <div className="debug-detail-body">
                              <p className="debug-prose">{entry.summary}</p>
                            </div>
                          </details>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="debug-foldable-body">
                    <div className="empty-state">No project selected, so there is no memory scope to inspect.</div>
                  </div>
                )}
              </details>

              <details open className="chat-panel debug-page-panel debug-fold-panel">
                <summary className="debug-foldable-summary debug-foldable-summary-large">
                  <div>
                    <span className="debug-kicker">Conversation</span>
                    <strong>Messages timeline</strong>
                  </div>
                  <span className="debug-count-pill">{activeSession.messages.length}</span>
                </summary>

                <div className="debug-foldable-body">
                  {activeSession.messages.length === 0 ? (
                    <div className="empty-state">This session has no messages yet.</div>
                  ) : (
                    <div className="debug-record-list">
                      {activeSession.messages.map((message) => (
                        <article key={message.id} className="debug-record-card">
                          <div className="debug-record-head">
                            <div>
                              <strong>{message.role}</strong>
                              <span>{formatDateTime(message.createdAt)}</span>
                            </div>
                            <span className="debug-status-chip debug-status-chip-neutral">
                              {message.imageAttachment ? "with screenshot" : "text"}
                            </span>
                          </div>
                          <p className="debug-prose">{message.content}</p>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </details>

              <details open className="chat-panel debug-page-panel debug-fold-panel">
                <summary className="debug-foldable-summary debug-foldable-summary-large">
                  <div>
                    <span className="debug-kicker">Execution</span>
                    <strong>Tasks and model calls</strong>
                  </div>
                  <span className="debug-count-pill">
                    {activeSession.tasks.length + activeSession.modelCalls.length}
                  </span>
                </summary>

                <div className="debug-foldable-body">
                  <div className="debug-execution-grid">
                    <section className="debug-card">
                      <div className="debug-card-head">
                        <span className="debug-kicker">Workflow</span>
                        <strong>Tasks</strong>
                      </div>
                      {activeSession.tasks.length === 0 ? (
                        <div className="empty-state">No workflow tasks were recorded for this session.</div>
                      ) : (
                        <div className="debug-record-list">
                          {activeSession.tasks.map((task) => (
                            <article key={task.id} className="debug-record-card">
                              <div className="debug-record-head">
                                <div>
                                  <strong>{task.title}</strong>
                                  <span>{task.id}</span>
                                </div>
                                <span className={`debug-status-chip ${taskStatusClassName(task.status)}`}>{task.status}</span>
                              </div>
                              {task.description ? <p className="debug-prose">{task.description}</p> : null}
                              <div className="debug-inline-meta">
                                {task.dependsOnTaskIds.length > 0 ? (
                                  <span>Depends on: {task.dependsOnTaskIds.join(", ")}</span>
                                ) : (
                                  <span>No dependencies</span>
                                )}
                                <span>Updated {formatDateTime(task.updatedAt)}</span>
                              </div>
                              {task.acceptanceCriteria.length > 0 ? (
                                <p className="debug-supporting-copy">
                                  Acceptance: {task.acceptanceCriteria.join(" | ")}
                                </p>
                              ) : null}
                              {task.executionNotes ? <p className="debug-supporting-copy">Execution: {task.executionNotes}</p> : null}
                              {task.verificationResult ? (
                                <p className="debug-supporting-copy">Verification: {task.verificationResult}</p>
                              ) : null}
                              {task.blockedReason ? <p className="debug-supporting-copy">Blocked: {task.blockedReason}</p> : null}
                            </article>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="debug-card">
                      <div className="debug-card-head">
                        <span className="debug-kicker">Inference</span>
                        <strong>Model calls</strong>
                      </div>
                      {activeSession.modelCalls.length === 0 ? (
                        <div className="empty-state">No model calls were recorded for this session.</div>
                      ) : (
                        <div className="debug-record-list">
                          {activeSession.modelCalls.map((call) => (
                            <ModelCallCard key={call.id} call={call} />
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              </details>

              <details className="chat-panel debug-page-panel debug-fold-panel">
                <summary className="debug-foldable-summary debug-foldable-summary-large">
                  <div>
                    <span className="debug-kicker">Diagnostics</span>
                    <strong>Prompt snapshots and raw I/O</strong>
                  </div>
                  <span className="debug-count-pill">
                    {activeSession.runEvents.filter((event) => event.eventType === "prompt_assembled").length +
                      activeSession.toolCalls.length}
                  </span>
                </summary>

                <div className="debug-foldable-body">
                  <section className="debug-card">
                    <div className="debug-card-head">
                      <span className="debug-kicker">Prompts</span>
                      <strong>Assembled model input</strong>
                    </div>
                    {activeSession.runEvents.filter((event) => event.eventType === "prompt_assembled").length === 0 ? (
                      <div className="empty-state">No prompt snapshots were recorded for this session.</div>
                    ) : (
                      <div className="debug-detail-list">
                        {activeSession.runEvents
                          .filter((event) => event.eventType === "prompt_assembled")
                          .map((event) => (
                            <PromptSnapshotCard key={event.id} event={event} />
                          ))}
                      </div>
                    )}
                  </section>

                  <section className="debug-card">
                    <div className="debug-card-head">
                      <span className="debug-kicker">Tools</span>
                      <strong>Tool calls and raw I/O</strong>
                    </div>
                    {activeSession.toolCalls.length === 0 ? (
                      <div className="empty-state">No tool calls were recorded for this session.</div>
                    ) : (
                      <div className="debug-detail-list">
                        {activeSession.toolCalls.map((call) => (
                          <details key={call.id} className="debug-detail-card">
                            <summary className="debug-detail-summary">
                              <div>
                                <strong>{call.toolName}</strong>
                                <span>#{call.sequence} · {formatDateTime(call.createdAt)}</span>
                              </div>
                              <div className="debug-detail-summary-meta">
                                <span className={`debug-status-chip ${toolStatusClassName(call.status)}`}>{call.status}</span>
                              </div>
                            </summary>
                            <div className="debug-detail-body">
                              <div className="debug-code-grid">
                                <div className="debug-code-block">
                                  <span>Input</span>
                                  <pre>{formatStructuredText(call.inputJson)}</pre>
                                </div>
                                <div className="debug-code-block">
                                  <span>Output</span>
                                  <pre>{call.outputJson ? formatStructuredText(call.outputJson) : "No output"}</pre>
                                </div>
                              </div>
                              {call.errorMessage ? (
                                <p className="debug-supporting-copy">Error: {call.errorMessage}</p>
                              ) : null}
                            </div>
                          </details>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              </details>
            </>
          ) : (
            <div className="empty-state">No session selected.</div>
          )}
        </section>
      </section>
    </main>
  );
}

function MetricCard(props: { label: string; value: string; note: string }) {
  return (
    <article className="debug-metric-card">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
      <small>{props.note}</small>
    </article>
  );
}

function Detail(props: { label: string; value: string }) {
  return (
    <>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </>
  );
}

function ModelCallCard({ call }: { call: DebugModelCall }) {
  return (
    <article className="debug-record-card">
      <div className="debug-record-head">
        <div>
          <strong>
            {call.provider} / {call.model}
          </strong>
          <span>{formatDateTime(call.createdAt)}</span>
        </div>
        <span className="debug-status-chip debug-status-chip-neutral">{call.finishReason ?? "completed"}</span>
      </div>
      <div className="debug-inline-meta">
        <span>Input {formatCount(call.inputTokens)}</span>
        <span>Output {formatCount(call.outputTokens)}</span>
        <span>Total {formatCount(call.totalTokens)}</span>
      </div>
      <div className="debug-inline-meta">
        <span>Reasoning {formatCount(call.reasoningTokens)}</span>
        <span>Cached {formatCount(call.cachedInputTokens)}</span>
        <span>{formatCurrency(call.estimatedCostUsd)}</span>
      </div>
    </article>
  );
}

function PromptSnapshotCard({ event }: { event: DebugRunEvent }) {
  const payload = parseJsonRecord(event.payloadJson);
  const phase = readString(payload, "phase") ?? "unknown";
  const agentMode = readString(payload, "agentMode") ?? "unknown";
  const systemPrompt = readString(payload, "systemPrompt") ?? "No system prompt recorded.";
  const messages = payload?.messages ?? "No messages recorded.";
  const memoryDebug = payload?.memoryDebug ?? null;

  return (
    <details className="debug-detail-card">
      <summary className="debug-detail-summary">
        <div>
          <strong>{phase}</strong>
          <span>{formatDateTime(event.createdAt)}</span>
        </div>
        <div className="debug-detail-summary-meta">
          <span className="debug-status-chip debug-status-chip-neutral">{agentMode}</span>
        </div>
      </summary>
      <div className="debug-detail-body">
        <div className="debug-inline-meta">
          <span>Event {event.eventType}</span>
          {readString(payload, "provider") ? <span>{readString(payload, "provider")} / {readString(payload, "model")}</span> : null}
          <span>Messages {readNumber(payload, "rawMessageCount") ?? "-"}</span>
        </div>
        {memoryDebug ? (
          <p className="debug-supporting-copy">Memory: {formatStructuredValue(memoryDebug)}</p>
        ) : null}
        <div className="debug-code-grid">
          <div className="debug-code-block">
            <span>System</span>
            <pre>{systemPrompt}</pre>
          </div>
          <div className="debug-code-block">
            <span>Messages</span>
            <pre>{formatStructuredValue(messages)}</pre>
          </div>
        </div>
      </div>
    </details>
  );
}

function formatCount(value?: number) {
  return typeof value === "number" ? value.toLocaleString() : "-";
}

function formatCurrency(value?: number | null) {
  if (typeof value !== "number") {
    return "-";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 0.01 ? 4 : 2,
    maximumFractionDigits: value < 0.01 ? 4 : 2
  }).format(value);
}

function formatDateTime(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function formatStructuredText(input: string) {
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return input;
  }
}

function formatStructuredValue(input: unknown) {
  if (typeof input === "string") {
    return input;
  }

  return JSON.stringify(input, null, 2);
}

function parseJsonRecord(input: string | null) {
  if (!input) {
    return null;
  }

  try {
    const parsed = JSON.parse(input);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readString(input: Record<string, unknown> | null, key: string) {
  const value = input?.[key];
  return typeof value === "string" ? value : null;
}

function readNumber(input: Record<string, unknown> | null, key: string) {
  const value = input?.[key];
  return typeof value === "number" ? value : null;
}

function formatWorkspaceLabel(input: string) {
  const normalized = input.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  return segments.at(-1) ?? input;
}

function sessionStatusClassName(status: string) {
  const normalized = status.toLowerCase();

  if (normalized.includes("done") || normalized.includes("complete")) {
    return "debug-status-chip-success";
  }

  if (normalized.includes("progress") || normalized.includes("running") || normalized.includes("active")) {
    return "debug-status-chip-info";
  }

  if (normalized.includes("fail") || normalized.includes("error") || normalized.includes("blocked")) {
    return "debug-status-chip-danger";
  }

  return "debug-status-chip-neutral";
}

function taskStatusClassName(status: string) {
  if (status === "done") {
    return "debug-status-chip-success";
  }

  if (status === "in_progress") {
    return "debug-status-chip-info";
  }

  return "debug-status-chip-neutral";
}

function toolStatusClassName(status: string) {
  return status === "success" ? "debug-status-chip-success" : "debug-status-chip-danger";
}

function buildDashboardHref(input: {
  sessionId?: string | null;
  projectId?: string | null;
}) {
  const params = new URLSearchParams();

  if (input.sessionId) {
    params.set("sessionId", input.sessionId);
  }

  if (input.projectId) {
    params.set("projectId", input.projectId);
  }

  const query = params.toString();
  return query.length > 0 ? `/dashboard?${query}` : "/dashboard";
}
