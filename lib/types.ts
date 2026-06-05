export type Provider = "openai" | "gemini";

export type ChatRole = "user" | "assistant";

export type ImageAttachment = {
  source: "roku_screenshot";
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: string;
};

export type TokenUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  estimatedCostUsd?: number;
};

export type WorkflowTaskStatus = "todo" | "in_progress" | "done";
export type EditMode = "read_only" | "edit_enabled";
export type RunStatus =
  | "queued"
  | "planning"
  | "executing"
  | "awaiting_user"
  | "finalizing"
  | "completed"
  | "failed"
  | "cancelled";
export type RunFailureStage = "planning" | "tool_execution" | "final_answer" | "persistence" | null;

export type WorkflowTask = {
  id: string;
  sessionId: string;
  runId: string | null;
  title: string;
  description: string | null;
  status: WorkflowTaskStatus;
  sortOrder: number;
  dependsOnTaskIds: string[];
  acceptanceCriteria: string[];
  executionNotes: string | null;
  verificationResult: string | null;
  blockedReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ToolCallStatus = "success" | "error";

export type ToolCallRecord = {
  id: string;
  sessionId: string;
  runId: string | null;
  sequence: number;
  toolName: string;
  inputJson: string;
  outputJson: string | null;
  status: ToolCallStatus;
  errorMessage: string | null;
  createdAt: string;
};

export type ChatMessage = {
  id: string;
  runId?: string | null;
  role: ChatRole;
  content: string;
  imageAttachment?: ImageAttachment | null;
  sequence: number;
  compacted: boolean;
  estimatedCostUsd: number;
  createdAt: string;
};

export type ProjectRecord = {
  id: string;
  name: string;
  workspacePath: string;
  description: string | null;
  hotMemory: string | null;
  projectUserMemory: string | null;
  defaultProvider: Provider | null;
  defaultModel: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SessionRecord = {
  id: string;
  projectId?: string | null;
  title: string | null;
  selectedProvider: Provider;
  selectedModel: string;
  workspacePath: string;
  editMode: EditMode;
  workflowStatus: string;
  summary: string | null;
  activeRunId?: string | null;
  totalEstimatedCostUsd: number;
  createdAt: string;
  updatedAt: string;
};

export type RunRecord = {
  id: string;
  sessionId: string;
  parentRunId: string | null;
  triggerMessageId: string | null;
  triggerUserContent: string;
  originalUserContent: string;
  status: RunStatus;
  failureStage: RunFailureStage;
  errorMessage: string | null;
  provider: Provider;
  model: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type DebugRunEvent = {
  id: string;
  runId: string;
  sessionId: string;
  eventType: string;
  payloadJson: string | null;
  createdAt: string;
};

export type SessionListPayload = {
  sessions: SessionRecord[];
};

export type ProjectWithSessions = ProjectRecord & {
  sessions: SessionRecord[];
  savedColdMemory: ProjectSavedColdMemoryEntry[];
};

export type MemoryDebugColdHit = {
  sessionId: string;
  runId: string | null;
  title: string;
  summary: string;
  score: number;
  sourceType: string;
  updatedAt: string;
};

export type MemoryDebugInfo = {
  projectId: string | null;
  hotMemory: {
    hotMemory: string | null;
    projectUserMemory: string | null;
  } | null;
  coldMemory: {
    triggered: boolean;
    reason: string;
    query: string;
    hitCount: number;
    hits: MemoryDebugColdHit[];
  };
};

export type ProjectSavedColdMemoryEntry = {
  sessionId: string;
  sessionTitle: string | null;
  runId: string | null;
  sourceType: string;
  title: string;
  summary: string;
  updatedAt: string;
};

export type ProjectListPayload = {
  projects: ProjectWithSessions[];
  unassignedSessions: SessionRecord[];
};

export type SessionPayload = {
  session: SessionRecord;
  messages: ChatMessage[];
  tasks: WorkflowTask[];
  toolCalls: ToolCallRecord[];
  runEvents: DebugRunEvent[];
  lastUsage: TokenUsage | null;
  totalUsage: TokenUsage;
};
