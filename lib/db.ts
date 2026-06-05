import { db, defaultWorkspacePath } from "@/lib/db/core";
import {
  type MessageRow,
  mapMessage,
  type ModelCallRow,
  type ProjectRow,
  mapProject,
  type RunRow,
  mapRun,
  type SessionRow,
  mapSession,
  type TaskRow,
  mapTask,
  type ToolCallRow,
  mapToolCall,
  normalizeUsage,
  type UsageRow
} from "@/lib/db/mappers";
import { initializeDatabaseSchema } from "@/lib/db/schema";
import { estimateModelCallCost } from "@/lib/model-catalog";
import { resolve } from "node:path";
import type {
  DebugRunEvent,
  EditMode,
  ImageAttachment,
  ProjectSavedColdMemoryEntry,
  ProjectRecord,
  ProjectWithSessions,
  Provider,
  RunFailureStage,
  RunRecord,
  RunStatus,
  SessionPayload,
  SessionRecord,
  TokenUsage,
  ToolCallRecord,
  ToolCallStatus,
  WorkflowTask,
  WorkflowTaskStatus
} from "@/lib/types";

initializeDatabaseSchema(db, defaultWorkspacePath);

type SessionSearchRow = {
  id: string;
  project_id: string;
  session_id: string;
  run_id: string | null;
  source_type: string;
  title: string;
  summary: string;
  keywords_json: string;
  created_at: string;
  updated_at: string;
};

type RunEventRow = {
  id: string;
  run_id: string;
  session_id: string;
  event_type: string;
  payload_json: string | null;
  created_at: string;
};

const selectProject = db.prepare<[string], ProjectRow>(`
  SELECT
    id,
    name,
    workspace_path,
    description,
    hot_memory,
    project_user_memory,
    default_provider,
    default_model,
    created_at,
    updated_at
  FROM projects
  WHERE id = ?
`);

const selectProjects = db.prepare<[], ProjectRow>(`
  SELECT
    id,
    name,
    workspace_path,
    description,
    hot_memory,
    project_user_memory,
    default_provider,
    default_model,
    created_at,
    updated_at
  FROM projects
  ORDER BY updated_at DESC, created_at DESC
`);

const selectSession = db.prepare<[string], SessionRow>(`
  SELECT
    id,
    project_id,
    title,
    selected_provider,
    selected_model,
    workspace_path,
    edit_mode,
    workflow_status,
    summary,
    active_run_id,
    total_estimated_cost_usd,
    created_at,
    updated_at
  FROM sessions
  WHERE id = ?
`);

const selectSessionIdsByProject = db.prepare<[string], { id: string }>(`
  SELECT id
  FROM sessions
  WHERE project_id = ?
`);

const insertProject = db.prepare(`
  INSERT INTO projects (
    id,
    name,
    workspace_path,
    description,
    hot_memory,
    project_user_memory,
    default_provider,
    default_model,
    created_at,
    updated_at
  )
  VALUES (
    @id,
    @name,
    @workspacePath,
    @description,
    @hotMemory,
    @projectUserMemory,
    @defaultProvider,
    @defaultModel,
    @createdAt,
    @updatedAt
  )
`);

const insertSession = db.prepare(`
  INSERT INTO sessions (id, project_id, title, selected_provider, selected_model, workspace_path, workflow_status, created_at, updated_at)
  VALUES (@id, @projectId, @title, @selectedProvider, @selectedModel, @workspacePath, 'active', @createdAt, @updatedAt)
`);

const deleteSessionStatement = db.prepare<[string]>(`
  DELETE FROM sessions
  WHERE id = ?
`);

const deleteProjectStatement = db.prepare<[string]>(`
  DELETE FROM projects
  WHERE id = ?
`);

const updateSessionSettingsStatement = db.prepare(`
  UPDATE sessions
  SET selected_provider = @selectedProvider,
      selected_model = @selectedModel,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateSessionWorkspaceStatement = db.prepare(`
  UPDATE sessions
  SET workspace_path = @workspacePath,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateSessionProjectStatement = db.prepare(`
  UPDATE sessions
  SET project_id = @projectId,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateSessionEditModeStatement = db.prepare(`
  UPDATE sessions
  SET edit_mode = @editMode,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const selectMessages = db.prepare<[string], MessageRow>(`
  SELECT id, run_id, role, content, image_attachment_json, sequence, compacted, estimated_cost_usd, created_at
  FROM messages
  WHERE session_id = ?
  ORDER BY sequence ASC
`);

const selectRunEvents = db.prepare<[string], RunEventRow>(`
  SELECT id, run_id, session_id, event_type, payload_json, created_at
  FROM run_events
  WHERE session_id = ?
  ORDER BY created_at DESC, id DESC
`);

const updateMessagesCompactedThroughSequenceStatement = db.prepare(`
  UPDATE messages
  SET compacted = 1
  WHERE session_id = @sessionId
    AND compacted = 0
    AND sequence <= @throughSequence
`);

const selectRecentSessions = db.prepare<[], SessionRow>(`
  SELECT
    id,
    project_id,
    title,
    selected_provider,
    selected_model,
    workspace_path,
    edit_mode,
    workflow_status,
    summary,
    active_run_id,
    total_estimated_cost_usd,
    created_at,
    updated_at
  FROM sessions
  ORDER BY updated_at DESC
  LIMIT 12
`);

const selectAllSessions = db.prepare<[], SessionRow>(`
  SELECT
    id,
    project_id,
    title,
    selected_provider,
    selected_model,
    workspace_path,
    edit_mode,
    workflow_status,
    summary,
    active_run_id,
    total_estimated_cost_usd,
    created_at,
    updated_at
  FROM sessions
  ORDER BY updated_at DESC
`);

const selectTasks = db.prepare<[string], TaskRow>(`
  SELECT
    id,
    session_id,
    run_id,
    title,
    description,
    status,
    sort_order,
    depends_on_task_ids,
    acceptance_criteria,
    execution_notes,
    verification_result,
    blocked_reason,
    created_at,
    updated_at
  FROM tasks
  WHERE session_id = ?
  ORDER BY sort_order ASC, created_at ASC
`);

const selectTask = db.prepare<[string, string], TaskRow>(`
  SELECT
    id,
    session_id,
    run_id,
    title,
    description,
    status,
    sort_order,
    depends_on_task_ids,
    acceptance_criteria,
    execution_notes,
    verification_result,
    blocked_reason,
    created_at,
    updated_at
  FROM tasks
  WHERE session_id = ? AND id = ?
`);

const selectToolCall = db.prepare<[string, string], ToolCallRow>(`
  SELECT rowid AS sequence, id, session_id, run_id, tool_name, input_json, output_json, status, error_message, created_at
  FROM tool_calls
  WHERE session_id = ? AND id = ?
`);

const selectRun = db.prepare<[string], RunRow>(`
  SELECT
    id,
    session_id,
    parent_run_id,
    trigger_message_id,
    trigger_user_content,
    original_user_content,
    status,
    failure_stage,
    error_message,
    provider,
    model,
    created_at,
    updated_at,
    completed_at
  FROM runs
  WHERE id = ?
`);

const selectLatestRunForSession = db.prepare<[string], RunRow>(`
  SELECT
    id,
    session_id,
    parent_run_id,
    trigger_message_id,
    trigger_user_content,
    original_user_content,
    status,
    failure_stage,
    error_message,
    provider,
    model,
    created_at,
    updated_at,
    completed_at
  FROM runs
  WHERE session_id = ?
  ORDER BY created_at DESC
  LIMIT 1
`);

const selectNextTaskOrder = db.prepare<[string], { nextSortOrder: number }>(`
  SELECT COALESCE(MAX(sort_order), 0) + 1 AS nextSortOrder
  FROM tasks
  WHERE session_id = ?
`);

const insertTask = db.prepare(`
  INSERT INTO tasks (
    id,
    session_id,
    run_id,
    title,
    description,
    status,
    sort_order,
    depends_on_task_ids,
    acceptance_criteria,
    execution_notes,
    verification_result,
    blocked_reason,
    created_at,
    updated_at
  )
  VALUES (
    @id,
    @sessionId,
    @runId,
    @title,
    @description,
    @status,
    @sortOrder,
    @dependsOnTaskIds,
    @acceptanceCriteria,
    @executionNotes,
    @verificationResult,
    @blockedReason,
    @createdAt,
    @updatedAt
  )
`);

const insertRun = db.prepare(`
  INSERT INTO runs (
    id,
    session_id,
    parent_run_id,
    trigger_message_id,
    trigger_user_content,
    original_user_content,
    status,
    failure_stage,
    error_message,
    provider,
    model,
    created_at,
    updated_at,
    completed_at
  ) VALUES (
    @id,
    @sessionId,
    @parentRunId,
    @triggerMessageId,
    @triggerUserContent,
    @originalUserContent,
    @status,
    @failureStage,
    @errorMessage,
    @provider,
    @model,
    @createdAt,
    @updatedAt,
    @completedAt
  )
`);

const insertRunEvent = db.prepare(`
  INSERT INTO run_events (id, run_id, session_id, event_type, payload_json, created_at)
  VALUES (@id, @runId, @sessionId, @eventType, @payloadJson, @createdAt)
`);

const updateRunStatusStatement = db.prepare(`
  UPDATE runs
  SET status = @status,
      failure_stage = @failureStage,
      error_message = @errorMessage,
      updated_at = @updatedAt,
      completed_at = @completedAt
  WHERE id = @runId
`);

const updateRunTriggerMessageStatement = db.prepare(`
  UPDATE runs
  SET trigger_message_id = @triggerMessageId,
      updated_at = @updatedAt
  WHERE id = @runId
`);

const updateSessionActiveRunStatement = db.prepare(`
  UPDATE sessions
  SET active_run_id = @activeRunId,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateTaskStatusStatement = db.prepare(`
  UPDATE tasks
  SET status = @status,
      blocked_reason = @blockedReason,
      updated_at = @updatedAt
  WHERE id = @taskId AND session_id = @sessionId
`);

const updateTaskExecutionStatement = db.prepare(`
  UPDATE tasks
  SET status = @status,
      execution_notes = @executionNotes,
      verification_result = @verificationResult,
      blocked_reason = @blockedReason,
      updated_at = @updatedAt
  WHERE id = @taskId AND session_id = @sessionId
`);

const selectToolCalls = db.prepare<[string], ToolCallRow>(`
  SELECT rowid AS sequence, id, session_id, run_id, tool_name, input_json, output_json, status, error_message, created_at
  FROM tool_calls
  WHERE session_id = ?
  ORDER BY sequence DESC
`);

const insertToolCall = db.prepare(`
  INSERT INTO tool_calls (id, session_id, run_id, tool_name, input_json, output_json, status, error_message, created_at)
  VALUES (@id, @sessionId, @runId, @toolName, @inputJson, @outputJson, @status, @errorMessage, @createdAt)
`);

const selectModelCalls = db.prepare<[string], ModelCallRow>(`
  SELECT
    id,
    session_id,
    run_id,
    assistant_message_id,
    provider,
    model,
    input_tokens,
    output_tokens,
    total_tokens,
    reasoning_tokens,
    cached_input_tokens,
    estimated_cost_usd,
    finish_reason,
    created_at
  FROM model_calls
  WHERE session_id = ?
  ORDER BY created_at DESC
`);

const selectLastUsage = db.prepare<[string], UsageRow>(`
  SELECT
    input_tokens AS inputTokens,
    output_tokens AS outputTokens,
    total_tokens AS totalTokens,
    reasoning_tokens AS reasoningTokens,
    cached_input_tokens AS cachedInputTokens
  FROM model_calls
  WHERE session_id = ?
  ORDER BY created_at DESC
  LIMIT 1
`);

const selectLastEstimatedCost = db.prepare<[string], { estimatedCostUsd: number | null }>(`
  SELECT estimated_cost_usd AS estimatedCostUsd
  FROM model_calls
  WHERE session_id = ?
  ORDER BY created_at DESC
  LIMIT 1
`);

const selectTotalUsage = db.prepare<[string], UsageRow>(`
  SELECT
    COALESCE(SUM(input_tokens), 0) AS inputTokens,
    COALESCE(SUM(output_tokens), 0) AS outputTokens,
    COALESCE(SUM(total_tokens), 0) AS totalTokens,
    COALESCE(SUM(reasoning_tokens), 0) AS reasoningTokens,
    COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens
  FROM model_calls
  WHERE session_id = ?
`);

const selectNextSequence = db.prepare<[string], { nextSequence: number }>(`
  SELECT COALESCE(MAX(sequence), 0) + 1 AS nextSequence
  FROM messages
  WHERE session_id = ?
`);

const insertMessage = db.prepare(`
  INSERT INTO messages (
    id,
    session_id,
    run_id,
    role,
    content,
    image_attachment_json,
    sequence,
    estimated_cost_usd,
    created_at
  )
  VALUES (
    @id,
    @sessionId,
    @runId,
    @role,
    @content,
    @imageAttachmentJson,
    @sequence,
    @estimatedCostUsd,
    @createdAt
  )
`);

const insertModelCall = db.prepare(`
  INSERT INTO model_calls (
    id, session_id, run_id, assistant_message_id, provider, model,
    input_tokens, output_tokens, total_tokens, reasoning_tokens, cached_input_tokens,
    estimated_cost_usd, finish_reason, created_at
  ) VALUES (
    @id, @sessionId, @runId, @assistantMessageId, @provider, @model,
    @inputTokens, @outputTokens, @totalTokens, @reasoningTokens, @cachedInputTokens,
    @estimatedCostUsd, @finishReason, @createdAt
  )
`);

const updateSessionTimestamp = db.prepare(`
  UPDATE sessions
  SET updated_at = @updatedAt
  WHERE id = @sessionId
`);

const incrementSessionEstimatedCostStatement = db.prepare(`
  UPDATE sessions
  SET total_estimated_cost_usd = total_estimated_cost_usd + @estimatedCostUsd,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateSessionTitleStatement = db.prepare(`
  UPDATE sessions
  SET title = @title,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateSessionSummaryStatement = db.prepare(`
  UPDATE sessions
  SET summary = @summary,
      updated_at = @updatedAt
  WHERE id = @sessionId
`);

const updateProjectStatement = db.prepare(`
  UPDATE projects
  SET name = @name,
      workspace_path = @workspacePath,
      description = @description,
      hot_memory = @hotMemory,
      project_user_memory = @projectUserMemory,
      default_provider = @defaultProvider,
      default_model = @defaultModel,
      updated_at = @updatedAt
  WHERE id = @projectId
`);

const touchProjectTimestampStatement = db.prepare(`
  UPDATE projects
  SET updated_at = @updatedAt
  WHERE id = @projectId
`);

const insertSessionSearchEntry = db.prepare(`
  INSERT INTO session_search (
    id,
    project_id,
    session_id,
    run_id,
    source_type,
    title,
    summary,
    keywords_json,
    created_at,
    updated_at
  ) VALUES (
    @id,
    @projectId,
    @sessionId,
    @runId,
    @sourceType,
    @title,
    @summary,
    @keywordsJson,
    @createdAt,
    @updatedAt
  )
`);

const deleteSessionSearchEntryForRun = db.prepare(`
  DELETE FROM session_search
  WHERE run_id = @runId
    AND source_type = @sourceType
`);

const deleteSessionSearchEntryForSession = db.prepare(`
  DELETE FROM session_search
  WHERE session_id = @sessionId
    AND run_id IS NULL
    AND source_type = @sourceType
`);

const selectSessionSearchByProject = db.prepare<[string], SessionSearchRow>(`
  SELECT
    id,
    project_id,
    session_id,
    run_id,
    source_type,
    title,
    summary,
    keywords_json,
    created_at,
    updated_at
  FROM session_search
  WHERE project_id = ?
  ORDER BY updated_at DESC, created_at DESC
  LIMIT 80
`);

function getSessionOrThrow(sessionId: string) {
  const row = selectSession.get(sessionId);

  if (!row) {
    throw new Error(`Session ${sessionId} was not found.`);
  }

  return row;
}

function recordSessionSearchEntry(input: {
  projectId: string;
  sessionId: string;
  runId?: string | null;
  sourceType: "run_summary" | "session_summary";
  title: string;
  summary: string;
  keywords: string[];
}) {
  const createdAt = new Date().toISOString();

  if (input.runId) {
    deleteSessionSearchEntryForRun.run({
      runId: input.runId,
      sourceType: input.sourceType
    });
  } else {
    deleteSessionSearchEntryForSession.run({
      sessionId: input.sessionId,
      sourceType: input.sourceType
    });
  }

  insertSessionSearchEntry.run({
    id: crypto.randomUUID(),
    projectId: input.projectId,
    sessionId: input.sessionId,
    runId: input.runId ?? null,
    sourceType: input.sourceType,
    title: input.title,
    summary: input.summary,
    keywordsJson: JSON.stringify(input.keywords),
    createdAt,
    updatedAt: createdAt
  });
}

function buildSessionSearchSummary(triggerUserContent: string, assistantContent: string) {
  const trigger = normalizePlainText(triggerUserContent, 220);
  const details = extractSessionSearchDetailPoints(assistantContent);

  if (details.length === 0) {
    return `Request: ${trigger}`;
  }

  return [`Request: ${trigger}`, "Key details:", ...details.map((detail) => `- ${detail}`)].join("\n");
}

function buildSessionSearchTitle(triggerUserContent: string) {
  const normalized = normalizePlainText(triggerUserContent, 72);
  return normalized.length > 0 ? normalized : "Session note";
}

function buildKeywordList(...values: string[]) {
  return Array.from(new Set(tokenizeKeywords(values.join(" ")))).slice(0, 24);
}

function tokenizeKeywords(value: string) {
  const stopwords = new Set([
    "the",
    "and",
    "that",
    "this",
    "with",
    "from",
    "have",
    "what",
    "when",
    "where",
    "which",
    "about",
    "there",
    "their",
    "would",
    "could",
    "should",
    "into",
    "after",
    "before",
    "again",
    "same",
    "continue"
  ]);

  return value
    .toLowerCase()
    .replace(/['’"`*_#>\-\[\]().,:;!?/\\]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3)
    .filter((token) => !stopwords.has(token));
}

function normalizePlainText(value: string, maxLength: number) {
  const normalized = value.replace(/\s+/g, " ").replace(/```[\s\S]*?```/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

function extractSessionSearchDetailPoints(value: string, maxPoints = 3) {
  const cleaned = value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[(.*?)\]\((.*?)\)/g, "$1")
    .replace(/[*_`>#]/g, " ")
    .replace(/\r\n/g, "\n");
  const lineCandidates = cleaned
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, "").trim())
    .filter(Boolean)
    .filter((line) => !/^(steps completed|final result|notes?)$/i.test(line));
  const sentenceCandidates = lineCandidates.flatMap((line) => splitSummarySentences(line));
  const unique = new Set<string>();
  const points: string[] = [];

  for (const candidate of sentenceCandidates) {
    const normalized = normalizeSessionSearchPoint(candidate);

    if (!normalized) {
      continue;
    }

    const dedupeKey = normalized.toLowerCase();
    if (unique.has(dedupeKey)) {
      continue;
    }

    unique.add(dedupeKey);
    points.push(normalized);

    if (points.length >= maxPoints) {
      break;
    }
  }

  return points;
}

function splitSummarySentences(value: string) {
  return value
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function normalizeTaskDependencyKey(value: string) {
  return value.trim().toLowerCase();
}

function resolveCurrentRunDependencyTaskIds(
  currentRunTasks: TaskRow[],
  dependsOnTaskIds: string[]
) {
  const existingTaskIds = new Set(currentRunTasks.map((task) => task.id));
  const taskIdsByNormalizedTitle = new Map<string, string[]>();

  for (const task of currentRunTasks) {
    const normalizedTitle = normalizeTaskDependencyKey(task.title);

    if (!normalizedTitle) {
      continue;
    }

    const matches = taskIdsByNormalizedTitle.get(normalizedTitle) ?? [];
    matches.push(task.id);
    taskIdsByNormalizedTitle.set(normalizedTitle, matches);
  }

  return dependsOnTaskIds.map((dependencyId) => {
    if (existingTaskIds.has(dependencyId)) {
      return dependencyId;
    }

    const titleMatches = taskIdsByNormalizedTitle.get(normalizeTaskDependencyKey(dependencyId)) ?? [];

    if (titleMatches.length === 1) {
      return titleMatches[0];
    }

    if (titleMatches.length > 1) {
      throw new Error(
        `Dependency task ${dependencyId} matched multiple current-run task titles. Use the exact task id instead.`
      );
    }

    throw new Error(
      `Dependency task ${dependencyId} was not found. dependsOnTaskIds must use an existing current-run task id; task titles only work after that task already exists in this run.`
    );
  });
}

function normalizeSessionSearchPoint(value: string) {
  const normalized = normalizePlainText(value, 140)
    .replace(/^(yes|yep|no|okay|ok|got it|understood)\s*[—,:-]?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return null;
  }

  if (
    /^(if you want|let me know|i can|you can|that gives you|this gives you|you could think of it as)/i.test(
      normalized
    )
  ) {
    return null;
  }

  return normalized;
}

function parseKeywordJson(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function recencyScore(updatedAt: string) {
  const updatedTime = Date.parse(updatedAt);

  if (Number.isNaN(updatedTime)) {
    return 0;
  }

  const ageDays = Math.max((Date.now() - updatedTime) / 86_400_000, 0);
  return Math.max(6 - Math.floor(ageDays), 0);
}

export function createSession(
  sessionId: string,
  provider: Provider,
  model: string,
  options?: {
    projectId?: string | null;
  }
): SessionPayload {
  const now = new Date().toISOString();
  const projectId = options?.projectId ?? null;
  const project = projectId ? selectProject.get(projectId) : null;

  if (projectId && !project) {
    throw new Error(`Project ${projectId} was not found.`);
  }

  const effectiveProvider = project?.default_provider ?? provider;
  const effectiveModel = project?.default_model ?? model;
  const effectiveWorkspacePath = project?.workspace_path ?? defaultWorkspacePath;

  insertSession.run({
    id: sessionId,
    projectId,
    title: "Workflow planning session",
    selectedProvider: effectiveProvider,
    selectedModel: effectiveModel,
    workspacePath: effectiveWorkspacePath,
    createdAt: now,
    updatedAt: now
  });

  if (projectId) {
    touchProjectTimestampStatement.run({
      projectId,
      updatedAt: now
    });
  }

  return getSessionPayload(sessionId);
}

function buildSessionTitle(content: string) {
  const normalized = content.replace(/\s+/g, " ").trim();

  if (normalized.length === 0) {
    return "Screenshot request";
  }

  if (normalized.length <= 48) {
    return normalized;
  }

  return `${normalized.slice(0, 45).trimEnd()}...`;
}

export function getSessionPayload(sessionId: string): SessionPayload {
  const session = mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
  const messages = selectMessages.all(sessionId).map(mapMessage);
  const tasks = selectTasks.all(sessionId).map(mapTask);
  const toolCalls = selectToolCalls.all(sessionId).map(mapToolCall);
  const runEvents = selectRunEvents.all(sessionId).map(mapRunEvent);
  const lastUsage = normalizeUsage(selectLastUsage.get(sessionId));
  const lastEstimatedCostUsd = selectLastEstimatedCost.get(sessionId)?.estimatedCostUsd ?? 0;
  if (lastUsage) {
    lastUsage.estimatedCostUsd = lastEstimatedCostUsd;
  }
  const totalUsage = normalizeUsage(selectTotalUsage.get(sessionId)) ?? {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedInputTokens: 0
  };
  totalUsage.estimatedCostUsd = session.totalEstimatedCostUsd;

  return {
    session,
    messages,
    tasks,
    toolCalls,
    runEvents,
    lastUsage,
    totalUsage
  };
}

export function getOrCreateSession(
  sessionId: string,
  provider: Provider,
  model: string,
  options?: {
    projectId?: string | null;
  }
) {
  const existing = selectSession.get(sessionId);

  if (!existing) {
    return createSession(sessionId, provider, model, options);
  }

  return getSessionPayload(sessionId);
}

export function updateSessionSettings(sessionId: string, provider: Provider, model: string): SessionPayload {
  const now = new Date().toISOString();

  updateSessionSettingsStatement.run({
    sessionId,
    selectedProvider: provider,
    selectedModel: model,
    updatedAt: now
  });

  return getSessionPayload(sessionId);
}

export function updateSessionWorkspace(sessionId: string, workspacePath: string): SessionPayload {
  const now = new Date().toISOString();
  const resolvedWorkspacePath = resolve(workspacePath);

  updateSessionWorkspaceStatement.run({
    sessionId,
    workspacePath: resolvedWorkspacePath,
    updatedAt: now
  });

  return getSessionPayload(sessionId);
}

export function updateSessionProject(sessionId: string, projectId: string | null): SessionPayload {
  const now = new Date().toISOString();

  if (projectId && !selectProject.get(projectId)) {
    throw new Error(`Project ${projectId} was not found.`);
  }

  updateSessionProjectStatement.run({
    sessionId,
    projectId,
    updatedAt: now
  });

  if (projectId) {
    touchProjectTimestampStatement.run({
      projectId,
      updatedAt: now
    });
  }

  return getSessionPayload(sessionId);
}

export function updateSessionEditMode(sessionId: string, editMode: EditMode): SessionPayload {
  const now = new Date().toISOString();

  updateSessionEditModeStatement.run({
    sessionId,
    editMode,
    updatedAt: now
  });

  return getSessionPayload(sessionId);
}

export function getSessionWorkspacePath(sessionId: string) {
  const session = mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
  return session.workspacePath;
}

export function getSessionEditMode(sessionId: string) {
  const session = mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
  return session.editMode;
}

export function getActiveRunId(sessionId: string) {
  const session = mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
  return session.activeRunId ?? null;
}

export function getLatestRun(sessionId: string) {
  const row = selectLatestRunForSession.get(sessionId);
  return row ? mapRun(row) : null;
}

export function deleteSession(sessionId: string) {
  const result = deleteSessionStatement.run(sessionId);

  if (result.changes === 0) {
    throw new Error(`Session ${sessionId} was not found.`);
  }

  return {
    deletedSessionId: sessionId,
    sessions: listRecentSessions()
  };
}

type StartRunInput = {
  sessionId: string;
  provider: Provider;
  model: string;
  triggerUserContent: string;
  originalUserContent: string;
  imageAttachment?: ImageAttachment | null;
  parentRunId?: string | null;
};

type PersistAssistantMessageInput = {
  sessionId: string;
  runId: string;
  provider: Provider;
  model: string;
  assistantContent: string;
  usage: TokenUsage;
  finishReason?: string;
};

const startRunTransaction = db.transaction((input: StartRunInput) => {
  const createdAt = new Date().toISOString();
  const runId = crypto.randomUUID();
  const userMessageId = crypto.randomUUID();
  const sequenceRow = selectNextSequence.get(input.sessionId);
  const userSequence = sequenceRow?.nextSequence ?? 1;

  insertMessage.run({
    id: userMessageId,
    sessionId: input.sessionId,
    runId,
    role: "user",
    content: input.triggerUserContent,
    imageAttachmentJson: input.imageAttachment ? JSON.stringify(input.imageAttachment) : null,
    sequence: userSequence,
    estimatedCostUsd: 0,
    createdAt
  });

  insertRun.run({
    id: runId,
    sessionId: input.sessionId,
    parentRunId: input.parentRunId ?? null,
    triggerMessageId: userMessageId,
    triggerUserContent: input.triggerUserContent,
    originalUserContent: input.originalUserContent,
    status: "queued",
    failureStage: null,
    errorMessage: null,
    provider: input.provider,
    model: input.model,
    createdAt,
    updatedAt: createdAt,
    completedAt: null
  });

  updateSessionSettingsStatement.run({
    sessionId: input.sessionId,
    selectedProvider: input.provider,
    selectedModel: input.model,
    updatedAt: createdAt
  });

  if (userSequence === 1) {
    updateSessionTitleStatement.run({
      sessionId: input.sessionId,
      title: buildSessionTitle(input.originalUserContent),
      updatedAt: createdAt
    });
  }

  updateSessionActiveRunStatement.run({
    sessionId: input.sessionId,
    activeRunId: runId,
    updatedAt: createdAt
  });

  insertRunEvent.run({
    id: crypto.randomUUID(),
    runId,
    sessionId: input.sessionId,
    eventType: "user_request_recorded",
    payloadJson: JSON.stringify({
      triggerUserContent: input.triggerUserContent,
      originalUserContent: input.originalUserContent,
      parentRunId: input.parentRunId ?? null
    }),
    createdAt
  });

  updateSessionTimestamp.run({
    sessionId: input.sessionId,
    updatedAt: createdAt
  });

    return {
      run: mapRun(selectRun.get(runId) as RunRow),
      userMessage: mapMessage({
        id: userMessageId,
        run_id: runId,
        role: "user",
        content: input.triggerUserContent,
        image_attachment_json: input.imageAttachment ? JSON.stringify(input.imageAttachment) : null,
        sequence: userSequence,
        compacted: 0,
        estimated_cost_usd: 0,
        created_at: createdAt
      })
    };
});

const persistAssistantMessageTransaction = db.transaction((input: PersistAssistantMessageInput) => {
  const createdAt = new Date().toISOString();
  const assistantMessageId = crypto.randomUUID();
  const sequenceRow = selectNextSequence.get(input.sessionId);
  const assistantSequence = sequenceRow?.nextSequence ?? 1;
  const estimatedCostUsd = estimateModelCallCost(input.provider, input.model, input.usage);
  const sessionRow = getSessionOrThrow(input.sessionId);

  insertMessage.run({
    id: assistantMessageId,
    sessionId: input.sessionId,
    runId: input.runId,
    role: "assistant",
    content: input.assistantContent,
    imageAttachmentJson: null,
    sequence: assistantSequence,
    estimatedCostUsd,
    createdAt
  });

  insertModelCall.run({
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    runId: input.runId,
    assistantMessageId,
    provider: input.provider,
    model: input.model,
    inputTokens: input.usage.inputTokens ?? null,
    outputTokens: input.usage.outputTokens ?? null,
    totalTokens: input.usage.totalTokens ?? null,
    reasoningTokens: input.usage.reasoningTokens ?? null,
    cachedInputTokens: input.usage.cachedInputTokens ?? null,
    estimatedCostUsd,
    finishReason: input.finishReason ?? null,
    createdAt
  });

  updateRunStatusStatement.run({
    runId: input.runId,
    status: "completed",
    failureStage: null,
    errorMessage: null,
    updatedAt: createdAt,
    completedAt: createdAt
  });

  updateSessionActiveRunStatement.run({
    sessionId: input.sessionId,
    activeRunId: null,
    updatedAt: createdAt
  });

  insertRunEvent.run({
    id: crypto.randomUUID(),
    runId: input.runId,
    sessionId: input.sessionId,
    eventType: "assistant_final_persisted",
    payloadJson: JSON.stringify({
      assistantMessageId,
      finishReason: input.finishReason ?? null
    }),
    createdAt
  });

  incrementSessionEstimatedCostStatement.run({
    sessionId: input.sessionId,
    estimatedCostUsd,
    updatedAt: createdAt
  });

  updateSessionTimestamp.run({
    sessionId: input.sessionId,
    updatedAt: createdAt
  });

  if (sessionRow.project_id) {
    const runRow = selectRun.get(input.runId) as RunRow | undefined;
    const triggerUserContent = runRow?.trigger_user_content ?? "";
    recordSessionSearchEntry({
      projectId: sessionRow.project_id,
      sessionId: input.sessionId,
      runId: input.runId,
      sourceType: "run_summary",
      title: buildSessionSearchTitle(triggerUserContent),
      summary: buildSessionSearchSummary(triggerUserContent, input.assistantContent),
      keywords: buildKeywordList(triggerUserContent, input.assistantContent)
    });
  }
});

export function startRun(input: StartRunInput) {
  getSessionOrThrow(input.sessionId);
  return startRunTransaction(input);
}

export function persistAssistantMessage(input: PersistAssistantMessageInput): SessionPayload {
  getSessionOrThrow(input.sessionId);
  persistAssistantMessageTransaction(input);
  return getSessionPayload(input.sessionId);
}

export function appendRunEvent(
  sessionId: string,
  runId: string,
  eventType: string,
  payload?: Record<string, unknown> | null
) {
  getSessionOrThrow(sessionId);
  insertRunEvent.run({
    id: crypto.randomUUID(),
    runId,
    sessionId,
    eventType,
    payloadJson: payload ? JSON.stringify(payload) : null,
    createdAt: new Date().toISOString()
  });
}

export function updateRunStatus(
  sessionId: string,
  runId: string,
  status: RunStatus,
  options?: {
    failureStage?: RunFailureStage;
    errorMessage?: string | null;
    completedAt?: string | null;
    clearActiveRun?: boolean;
    eventType?: string;
    eventPayload?: Record<string, unknown> | null;
  }
) {
  getSessionOrThrow(sessionId);

  const updatedAt = new Date().toISOString();
  updateRunStatusStatement.run({
    runId,
    status,
    failureStage: options?.failureStage ?? null,
    errorMessage: options?.errorMessage ?? null,
    updatedAt,
    completedAt: options?.completedAt ?? null
  });

  if (options?.clearActiveRun) {
    updateSessionActiveRunStatement.run({
      sessionId,
      activeRunId: null,
      updatedAt
    });
  }

  if (options?.eventType) {
    appendRunEvent(sessionId, runId, options.eventType, options.eventPayload ?? null);
  }

  updateSessionTimestamp.run({
    sessionId,
    updatedAt
  });

  return mapRun(selectRun.get(runId) as RunRow);
}

export function createWorkflowTask(
  sessionId: string,
  title: string,
  description?: string | null,
  status: WorkflowTaskStatus = "todo",
  options?: {
    dependsOnTaskIds?: string[];
    acceptanceCriteria?: string[];
  }
): WorkflowTask {
  getSessionOrThrow(sessionId);

  const now = new Date().toISOString();
  const runId = getActiveRunId(sessionId);
  const orderRow = selectNextTaskOrder.get(sessionId);
  const taskId = crypto.randomUUID();
  const currentRunTasks = selectTasks.all(sessionId).filter((task) => task.run_id === runId);
  const dependsOnTaskIds = resolveCurrentRunDependencyTaskIds(
    currentRunTasks,
    options?.dependsOnTaskIds ?? []
  );

  insertTask.run({
    id: taskId,
    sessionId,
    runId,
    title,
    description: description ?? null,
    status,
    sortOrder: orderRow?.nextSortOrder ?? 1,
    dependsOnTaskIds: JSON.stringify(dependsOnTaskIds),
    acceptanceCriteria: JSON.stringify(options?.acceptanceCriteria ?? []),
    executionNotes: null,
    verificationResult: null,
    blockedReason: null,
    createdAt: now,
    updatedAt: now
  });

  updateSessionTimestamp.run({
    sessionId,
    updatedAt: now
  });

  if (runId) {
    appendRunEvent(sessionId, runId, "task_created", {
      taskId,
      title,
      status
    });
  }

  return mapTask(selectTask.get(sessionId, taskId) as TaskRow);
}

export function listWorkflowTasks(sessionId: string, options?: { runId?: string | null }): WorkflowTask[] {
  getSessionOrThrow(sessionId);
  const tasks = selectTasks.all(sessionId).map(mapTask);

  if (options && Object.prototype.hasOwnProperty.call(options, "runId")) {
    return tasks.filter((task) => task.runId === (options.runId ?? null));
  }

  return tasks;
}

export function updateWorkflowTaskStatus(
  sessionId: string,
  taskId: string,
  status: WorkflowTaskStatus,
  options?: {
    blockedReason?: string | null;
  }
): WorkflowTask {
  getSessionOrThrow(sessionId);

  const now = new Date().toISOString();
  const result = updateTaskStatusStatement.run({
    sessionId,
    taskId,
    status,
    blockedReason: options?.blockedReason ?? null,
    updatedAt: now
  });

  if (result.changes === 0) {
    throw new Error(`Task ${taskId} was not found.`);
  }

  updateSessionTimestamp.run({
    sessionId,
    updatedAt: now
  });

  const task = mapTask(selectTask.get(sessionId, taskId) as TaskRow);
  if (task.runId) {
    appendRunEvent(sessionId, task.runId, "task_status_updated", {
      taskId,
      status,
      blockedReason: options?.blockedReason ?? null
    });
  }

  return task;
}

export function updateWorkflowTaskExecution(
  sessionId: string,
  taskId: string,
  input: {
    status: WorkflowTaskStatus;
    executionNotes?: string | null;
    verificationResult?: string | null;
    blockedReason?: string | null;
  }
): WorkflowTask {
  getSessionOrThrow(sessionId);

  const now = new Date().toISOString();
  const result = updateTaskExecutionStatement.run({
    sessionId,
    taskId,
    status: input.status,
    executionNotes: input.executionNotes ?? null,
    verificationResult: input.verificationResult ?? null,
    blockedReason: input.blockedReason ?? null,
    updatedAt: now
  });

  if (result.changes === 0) {
    throw new Error(`Task ${taskId} was not found.`);
  }

  updateSessionTimestamp.run({
    sessionId,
    updatedAt: now
  });

  const task = mapTask(selectTask.get(sessionId, taskId) as TaskRow);
  if (task.runId) {
    appendRunEvent(sessionId, task.runId, "task_execution_updated", {
      taskId,
      status: input.status
    });
  }

  return task;
}

export function saveSessionSummary(sessionId: string, summary: string): SessionRecord {
  const sessionRow = getSessionOrThrow(sessionId);

  const now = new Date().toISOString();
  updateSessionSummaryStatement.run({
    sessionId,
    summary,
    updatedAt: now
  });

  if (sessionRow.project_id) {
    recordSessionSearchEntry({
      projectId: sessionRow.project_id,
      sessionId,
      runId: null,
      sourceType: "session_summary",
      title: buildSessionSearchTitle(summary),
      summary: normalizePlainText(summary, 520),
      keywords: buildKeywordList(summary)
    });
  }

  return mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
}

export function markMessagesCompactedThroughSequence(sessionId: string, throughSequence: number): number {
  getSessionOrThrow(sessionId);

  const result = updateMessagesCompactedThroughSequenceStatement.run({
    sessionId,
    throughSequence
  });

  return Number(result.changes ?? 0);
}

export function recordToolCall(input: {
  sessionId: string;
  runId?: string | null;
  toolName: string;
  input: unknown;
  output?: unknown;
  status: ToolCallStatus;
  errorMessage?: string | null;
}): ToolCallRecord {
  getSessionOrThrow(input.sessionId);

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const runId = input.runId === undefined ? getActiveRunId(input.sessionId) : input.runId;

  insertToolCall.run({
    id,
    sessionId: input.sessionId,
    runId,
    toolName: input.toolName,
    inputJson: JSON.stringify(input.input),
    outputJson: input.output === undefined ? null : JSON.stringify(input.output),
    status: input.status,
    errorMessage: input.errorMessage ?? null,
    createdAt
  });

  updateSessionTimestamp.run({
    sessionId: input.sessionId,
    updatedAt: createdAt
  });

  if (runId) {
    appendRunEvent(input.sessionId, runId, "tool_recorded", {
      toolCallId: id,
      toolName: input.toolName,
      status: input.status
    });
  }

  return mapToolCall(selectToolCall.get(input.sessionId, id) as ToolCallRow);
}

export type DebugModelCall = {
  id: string;
  sessionId: string;
  runId: string | null;
  assistantMessageId: string | null;
  provider: Provider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
  estimatedCostUsd: number;
  finishReason: string | null;
  createdAt: string;
};

export type DebugSessionView = SessionPayload & {
  modelCalls: DebugModelCall[];
  runEvents: DebugRunEvent[];
  project: ProjectWithSessions | null;
};

function mapRunEvent(row: RunEventRow): DebugRunEvent {
  return {
    id: row.id,
    runId: row.run_id,
    sessionId: row.session_id,
    eventType: row.event_type,
    payloadJson: row.payload_json,
    createdAt: row.created_at
  };
}

function mapModelCall(row: ModelCallRow): DebugModelCall {
  return {
    id: row.id,
    sessionId: row.session_id,
    runId: row.run_id,
    assistantMessageId: row.assistant_message_id,
    provider: row.provider,
    model: row.model,
    inputTokens: row.input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    totalTokens: row.total_tokens ?? 0,
    reasoningTokens: row.reasoning_tokens ?? 0,
    cachedInputTokens: row.cached_input_tokens ?? 0,
    estimatedCostUsd: row.estimated_cost_usd ?? 0,
    finishReason: row.finish_reason,
    createdAt: row.created_at
  };
}

export function listRecentSessions(): SessionRecord[] {
  return selectRecentSessions.all().map((row) => mapSession(row, defaultWorkspacePath));
}

export function listAllSessions(): SessionRecord[] {
  return selectAllSessions.all().map((row) => mapSession(row, defaultWorkspacePath));
}

export function createProject(input: {
  name: string;
  workspacePath: string;
  description?: string | null;
  hotMemory?: string | null;
  projectUserMemory?: string | null;
  defaultProvider?: Provider | null;
  defaultModel?: string | null;
}): ProjectRecord {
  const now = new Date().toISOString();
  const projectId = crypto.randomUUID();
  const resolvedWorkspacePath = resolve(input.workspacePath);

  insertProject.run({
    id: projectId,
    name: input.name.trim(),
    workspacePath: resolvedWorkspacePath,
    description: input.description ?? null,
    hotMemory: input.hotMemory ?? null,
    projectUserMemory: input.projectUserMemory ?? null,
    defaultProvider: input.defaultProvider ?? null,
    defaultModel: input.defaultModel ?? null,
    createdAt: now,
    updatedAt: now
  });

  return mapProject(selectProject.get(projectId) as ProjectRow);
}

export function updateProject(
  projectId: string,
  input: {
    name?: string;
    workspacePath?: string;
    description?: string | null;
    hotMemory?: string | null;
    projectUserMemory?: string | null;
    defaultProvider?: Provider | null;
    defaultModel?: string | null;
  }
): ProjectRecord {
  const existing = selectProject.get(projectId);

  if (!existing) {
    throw new Error(`Project ${projectId} was not found.`);
  }

  const updatedAt = new Date().toISOString();
  updateProjectStatement.run({
    projectId,
    name: input.name?.trim() || existing.name,
    workspacePath: input.workspacePath ? resolve(input.workspacePath) : existing.workspace_path,
    description: input.description === undefined ? existing.description : input.description,
    hotMemory: input.hotMemory === undefined ? existing.hot_memory : input.hotMemory,
    projectUserMemory:
      input.projectUserMemory === undefined ? existing.project_user_memory : input.projectUserMemory,
    defaultProvider: input.defaultProvider === undefined ? existing.default_provider : input.defaultProvider,
    defaultModel: input.defaultModel === undefined ? existing.default_model : input.defaultModel,
    updatedAt
  });

  return mapProject(selectProject.get(projectId) as ProjectRow);
}

export function deleteProject(projectId: string) {
  const existing = selectProject.get(projectId);

  if (!existing) {
    throw new Error(`Project ${projectId} was not found.`);
  }

  deleteProjectTransaction(projectId);
}

const deleteProjectTransaction = db.transaction((projectId: string) => {
  const sessionIds = selectSessionIdsByProject.all(projectId).map((row) => row.id);

  for (const sessionId of sessionIds) {
    deleteSessionStatement.run(sessionId);
  }

  deleteProjectStatement.run(projectId);
});

export function getProject(projectId: string): ProjectRecord | null {
  const row = selectProject.get(projectId);
  return row ? mapProject(row) : null;
}

export function getProjectForSession(sessionId: string): ProjectRecord | null {
  const session = mapSession(getSessionOrThrow(sessionId), defaultWorkspacePath);
  if (!session.projectId) {
    return null;
  }

  return getProject(session.projectId);
}

export type ProjectColdMemoryHit = {
  sessionId: string;
  runId: string | null;
  title: string;
  summary: string;
  score: number;
  sourceType: string;
  updatedAt: string;
};

export function findProjectColdMemory(
  projectId: string,
  query: string,
  options?: {
    excludeSessionId?: string | null;
    limit?: number;
  }
): ProjectColdMemoryHit[] {
  const queryKeywords = buildKeywordList(query);

  if (queryKeywords.length === 0) {
    return [];
  }

  const rows = selectSessionSearchByProject.all(projectId);

  return rows
    .filter((row) => row.session_id !== (options?.excludeSessionId ?? "__never__"))
    .map((row) => {
      const persistedKeywords = parseKeywordJson(row.keywords_json);
      const fallbackKeywords = tokenizeKeywords(`${row.title}\n${row.summary}`);
      const rowKeywords = new Set([...persistedKeywords, ...fallbackKeywords]);
      const overlap = queryKeywords.filter((keyword) => rowKeywords.has(keyword)).length;
      const titleTokens = new Set(tokenizeKeywords(row.title));
      const titleOverlap = queryKeywords.filter((keyword) => titleTokens.has(keyword)).length;
      const score = overlap * 10 + titleOverlap * 4 + recencyScore(row.updated_at);

      return {
        sessionId: row.session_id,
        runId: row.run_id,
        title: row.title,
        summary: row.summary,
        score,
        sourceType: row.source_type,
        updatedAt: row.updated_at
      };
    })
    .filter((row) => row.score > 0)
    .sort((left, right) => right.score - left.score || right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, options?.limit ?? 4);
}

export function listProjectSavedColdMemory(projectId: string, limit = 6): ProjectSavedColdMemoryEntry[] {
  return selectSessionSearchByProject
    .all(projectId)
    .slice(0, limit)
    .map((row) => ({
      sessionId: row.session_id,
      sessionTitle: selectSession.get(row.session_id)?.title ?? null,
      runId: row.run_id,
      sourceType: row.source_type,
      title: row.title,
      summary: row.summary,
      updatedAt: row.updated_at
    }));
}

export function listProjectsWithSessions(): ProjectWithSessions[] {
  const projects = selectProjects.all().map(mapProject);
  const sessions = listAllSessions();
  const sessionsByProjectId = new Map<string, SessionRecord[]>();

  sessions.forEach((session) => {
    if (!session.projectId) {
      return;
    }

    const bucket = sessionsByProjectId.get(session.projectId) ?? [];
    bucket.push(session);
    sessionsByProjectId.set(session.projectId, bucket);
  });

  return projects.map((project) => ({
    ...project,
    savedColdMemory: listProjectSavedColdMemory(project.id),
    sessions: (sessionsByProjectId.get(project.id) ?? []).sort(
      (left, right) => right.updatedAt.localeCompare(left.updatedAt)
    )
  }));
}

export function listUnassignedSessions(): SessionRecord[] {
  return listAllSessions().filter((session) => !session.projectId);
}

export function getDebugSessionView(sessionId: string): DebugSessionView {
  const payload = getSessionPayload(sessionId);
  const modelCalls = selectModelCalls.all(sessionId).map(mapModelCall);
  const project = payload.session.projectId
    ? listProjectsWithSessions().find((candidate) => candidate.id === payload.session.projectId) ?? null
    : null;

  return {
    ...payload,
    modelCalls,
    project
  };
}
