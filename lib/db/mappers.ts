import type {
  ChatMessage,
  ImageAttachment,
  ProjectRecord,
  RunFailureStage,
  RunRecord,
  RunStatus,
  SessionRecord,
  TokenUsage,
  ToolCallRecord,
  ToolCallStatus,
  WorkflowTask,
  WorkflowTaskStatus
} from "@/lib/types";

export type ProjectRow = {
  id: string;
  name: string;
  workspace_path: string;
  description: string | null;
  hot_memory: string | null;
  project_user_memory: string | null;
  default_provider: SessionRecord["selectedProvider"] | null;
  default_model: string | null;
  created_at: string;
  updated_at: string;
};

export type SessionRow = {
  id: string;
  project_id: string | null;
  title: string | null;
  selected_provider: SessionRecord["selectedProvider"];
  selected_model: string;
  workspace_path: string | null;
  edit_mode: SessionRecord["editMode"] | null;
  workflow_status: string;
  summary: string | null;
  active_run_id: string | null;
  total_estimated_cost_usd: number | null;
  created_at: string;
  updated_at: string;
};

export type MessageRow = {
  id: string;
  run_id: string | null;
  role: "user" | "assistant";
  content: string;
  image_attachment_json: string | null;
  sequence: number;
  compacted: number;
  estimated_cost_usd: number | null;
  created_at: string;
};

export type UsageRow = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reasoningTokens: number | null;
  cachedInputTokens: number | null;
};

export type ModelCallRow = {
  id: string;
  session_id: string;
  run_id: string | null;
  assistant_message_id: string | null;
  provider: SessionRecord["selectedProvider"];
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  reasoning_tokens: number | null;
  cached_input_tokens: number | null;
  estimated_cost_usd: number | null;
  finish_reason: string | null;
  created_at: string;
};

export type TaskRow = {
  id: string;
  session_id: string;
  run_id: string | null;
  title: string;
  description: string | null;
  status: WorkflowTaskStatus;
  sort_order: number;
  depends_on_task_ids: string;
  acceptance_criteria: string;
  execution_notes: string | null;
  verification_result: string | null;
  blocked_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type ToolCallRow = {
  id: string;
  session_id: string;
  run_id: string | null;
  sequence: number;
  tool_name: string;
  input_json: string;
  output_json: string | null;
  status: ToolCallStatus;
  error_message: string | null;
  created_at: string;
};

export type RunRow = {
  id: string;
  session_id: string;
  parent_run_id: string | null;
  trigger_message_id: string | null;
  trigger_user_content: string;
  original_user_content: string;
  status: RunStatus;
  failure_stage: RunFailureStage;
  error_message: string | null;
  provider: SessionRecord["selectedProvider"];
  model: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

export function mapProject(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    workspacePath: row.workspace_path,
    description: row.description,
    hotMemory: row.hot_memory,
    projectUserMemory: row.project_user_memory,
    defaultProvider: row.default_provider,
    defaultModel: row.default_model,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function mapSession(row: SessionRow, defaultWorkspacePath: string): SessionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    selectedProvider: row.selected_provider,
    selectedModel: row.selected_model,
    workspacePath: row.workspace_path ?? defaultWorkspacePath,
    editMode: row.edit_mode === "edit_enabled" ? "edit_enabled" : "read_only",
    workflowStatus: row.workflow_status,
    summary: row.summary,
    activeRunId: row.active_run_id,
    totalEstimatedCostUsd: row.total_estimated_cost_usd ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function mapMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    runId: row.run_id,
    role: row.role,
    content: row.content,
    imageAttachment: parseImageAttachment(row.image_attachment_json),
    sequence: row.sequence,
    compacted: row.compacted === 1,
    estimatedCostUsd: row.estimated_cost_usd ?? 0,
    createdAt: row.created_at
  };
}

export function normalizeUsage(row: UsageRow | undefined | null): TokenUsage | null {
  if (!row) {
    return null;
  }

  return {
    inputTokens: row.inputTokens ?? 0,
    outputTokens: row.outputTokens ?? 0,
    totalTokens: row.totalTokens ?? 0,
    reasoningTokens: row.reasoningTokens ?? 0,
    cachedInputTokens: row.cachedInputTokens ?? 0
  };
}

export function mapTask(row: TaskRow): WorkflowTask {
  return {
    id: row.id,
    sessionId: row.session_id,
    runId: row.run_id,
    title: row.title,
    description: row.description,
    status: row.status,
    sortOrder: row.sort_order,
    dependsOnTaskIds: parseJsonStringArray(row.depends_on_task_ids),
    acceptanceCriteria: parseJsonStringArray(row.acceptance_criteria),
    executionNotes: row.execution_notes,
    verificationResult: row.verification_result,
    blockedReason: row.blocked_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function mapToolCall(row: ToolCallRow): ToolCallRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    runId: row.run_id,
    sequence: row.sequence,
    toolName: row.tool_name,
    inputJson: row.input_json,
    outputJson: row.output_json,
    status: row.status,
    errorMessage: row.error_message,
    createdAt: row.created_at
  };
}

export function mapRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    parentRunId: row.parent_run_id,
    triggerMessageId: row.trigger_message_id,
    triggerUserContent: row.trigger_user_content,
    originalUserContent: row.original_user_content,
    status: row.status,
    failureStage: row.failure_stage,
    errorMessage: row.error_message,
    provider: row.provider,
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at
  };
}

function parseJsonStringArray(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function parseImageAttachment(value: string | null | undefined): ImageAttachment | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as Partial<ImageAttachment>;

    if (
      parsed.source !== "roku_screenshot" ||
      typeof parsed.dataUrl !== "string" ||
      typeof parsed.mimeType !== "string" ||
      typeof parsed.width !== "number" ||
      typeof parsed.height !== "number" ||
      typeof parsed.createdAt !== "string"
    ) {
      return null;
    }

    return {
      source: parsed.source,
      dataUrl: parsed.dataUrl,
      mimeType: parsed.mimeType,
      width: parsed.width,
      height: parsed.height,
      createdAt: parsed.createdAt
    };
  } catch {
    return null;
  }
}
