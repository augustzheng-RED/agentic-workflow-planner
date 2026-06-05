"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { DebugPanel } from "@/components/debug-panel";
import { MessageContent } from "@/components/message-content";
import { RokuDevelopPanel } from "@/components/roku-develop-panel";
import { SessionRail } from "@/components/session-rail";
import {
  defaultModel,
  defaultProvider,
  getDefaultModelForProvider,
  getModelLabel,
  providerModels
} from "@/lib/model-catalog";
import type {
  ChatMessage,
  DebugRunEvent,
  ImageAttachment,
  Provider,
  ProjectRecord,
  ProjectListPayload,
  ProjectWithSessions,
  SessionListPayload,
  SessionPayload,
  SessionRecord,
  TokenUsage,
  ToolCallRecord,
  WorkflowTask,
  EditMode
} from "@/lib/types";

const agentStatusMessages = [
  "Agent analyzing...",
  "Agent planning...",
  "Agent thinking...",
  "Agent implementing...",
  "Agent composing final answer..."
];

const columnLayoutStorageKey = "workflow-column-layout";
const defaultColumnLayout = {
  sessions: 280,
  right: 420
};
const minSessionsColumn = 190;
const maxSessionsColumn = 420;
const minChatColumn = 360;
const minRightColumn = 320;
const maxRightColumn = 960;

type ProgressEvent = {
  id: string;
  content: string;
};

type PendingEditApproval = {
  proposalToolCallId: string;
};

type TimelineMessage =
  | ChatMessage
  | {
      id: string;
      role: "progress";
      content: string;
      estimatedCostUsd: 0;
      createdAt: string;
    };

type RenderedTimelineEntry =
  | {
      kind: "message";
      message: Exclude<TimelineMessage, { role: "progress" }>;
      attachedProgress: Array<Extract<TimelineMessage, { role: "progress" }>>;
      attachedTasks: WorkflowTask[];
    }
  | {
      kind: "progress";
      message: Extract<TimelineMessage, { role: "progress" }>;
    };

type WorklogUpdate = {
  id: string;
  body: string;
  activitySummary: string | null;
  accent: "default" | "proposal";
};

type WorkflowTrackerProps = {
  tasks: WorkflowTask[];
  progressMessages?: Array<Extract<TimelineMessage, { role: "progress" }>>;
  completedAt?: string;
  live?: boolean;
};

export default function Home() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider>(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [workspacePath, setWorkspacePath] = useState("");
  const [editMode, setEditMode] = useState<EditMode>("read_only");
  const [sessionSummary, setSessionSummary] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [pendingScreenshot, setPendingScreenshot] = useState<ImageAttachment | null>(null);
  const [messages, setMessages] = useState<TimelineMessage[]>([]);
  const [tasks, setTasks] = useState<WorkflowTask[]>([]);
  const [toolCalls, setToolCalls] = useState<ToolCallRecord[]>([]);
  const [runEvents, setRunEvents] = useState<DebugRunEvent[]>([]);
  const [progressEvents, setProgressEvents] = useState<ProgressEvent[]>([]);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const [pendingEditApproval, setPendingEditApproval] = useState<PendingEditApproval | null>(null);
  const [activeWorkflowRunId, setActiveWorkflowRunId] = useState<string | null>(null);
  const [recentSessions, setRecentSessions] = useState<SessionRecord[]>([]);
  const [projects, setProjects] = useState<ProjectWithSessions[]>([]);
  const [unassignedSessions, setUnassignedSessions] = useState<SessionRecord[]>([]);
  const [lastUsage, setLastUsage] = useState<TokenUsage | null>(null);
  const [totalUsage, setTotalUsage] = useState<TokenUsage>({
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedInputTokens: 0
  });
  const [isSending, setIsSending] = useState(false);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [columnLayout, setColumnLayout] = useState(defaultColumnLayout);
  const seenProgressToolCallIds = useRef<Set<string>>(new Set());
  const runBaselineToolCallIds = useRef<Set<string>>(new Set());
  const dismissedEditProposalIds = useRef<Set<string>>(new Set());
  const agentStatusIndex = useRef(0);
  const activeRunId = useRef<string | null>(null);
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const renderedTimeline = buildRenderedTimeline(messages, tasks);
  const currentRunTasks = activeWorkflowRunId
    ? tasks.filter((task) => task.runId === activeWorkflowRunId)
    : tasks.filter((task) => task.status === "in_progress");

  function mergePromptIntoComposer(prompt: string) {
    setInput((current) => {
      const trimmedCurrent = current.trim();
      return trimmedCurrent.length > 0 ? `${trimmedCurrent}\n\n${prompt}` : prompt;
    });
  }

  useEffect(() => {
    void restoreSession();
    restoreColumnLayout();
  }, []);

  useEffect(() => {
    window.localStorage.setItem(columnLayoutStorageKey, JSON.stringify(columnLayout));
  }, [columnLayout]);

  async function refreshSessionList() {
    const collections = await fetchCollections();
    applyCollections(collections);
  }

  async function fetchCollections() {
    const [sessionResponse, projectResponse] = await Promise.all([
      fetch("/api/session", {
        method: "GET"
      }),
      fetch("/api/project", {
        method: "GET"
      })
    ]);

    let sessions: SessionRecord[] = [];
    let projectCollection: ProjectListPayload = {
      projects: [],
      unassignedSessions: []
    };

    if (sessionResponse.ok) {
      const data: SessionListPayload = await sessionResponse.json();
      sessions = data.sessions;
    }

    if (projectResponse.ok) {
      const data: ProjectListPayload = await projectResponse.json();
      projectCollection = data;
    }

    return {
      sessions,
      ...projectCollection
    };
  }

  function applyCollections(collections: {
    sessions: SessionRecord[];
    projects: ProjectWithSessions[];
    unassignedSessions: SessionRecord[];
  }) {
    setRecentSessions(collections.sessions);
    setProjects(collections.projects);
    setUnassignedSessions(collections.unassignedSessions);
  }

  function resetSessionState(next: {
    projectId?: string | null;
    provider?: Provider;
    model?: string;
    workspacePath?: string;
    editMode?: EditMode;
  } = {}) {
    dismissedEditProposalIds.current = new Set();
    seenProgressToolCallIds.current = new Set();
    runBaselineToolCallIds.current = new Set();
    activeRunId.current = null;
    setActiveWorkflowRunId(null);
    setSessionId(null);
    setProvider(next.provider ?? defaultProvider);
    setModel(next.model ?? defaultModel);
    setWorkspacePath(next.workspacePath ?? "");
    setEditMode(next.editMode ?? "read_only");
    setSessionSummary(null);
    setActiveProjectId(next.projectId ?? null);
    setMessages([]);
    setTasks([]);
    setToolCalls([]);
    setRunEvents([]);
    setProgressEvents([]);
    setAgentStatus(null);
    setPendingEditApproval(null);
    setLastUsage(null);
    setTotalUsage(emptyUsageTotals());
    window.localStorage.removeItem("workflow-session-id");
  }

  function openDraftSession(projectId?: string | null) {
    const targetProject = projectId ? projects.find((candidate) => candidate.id === projectId) ?? null : null;

    resetSessionState({
      projectId: targetProject?.id ?? null,
      provider: targetProject?.defaultProvider ?? provider,
      model:
        targetProject?.defaultModel ??
        (targetProject?.defaultProvider ? getDefaultModelForProvider(targetProject.defaultProvider) : model),
      workspacePath: targetProject?.workspacePath ?? workspacePath,
      editMode: "read_only"
    });
  }

  async function createPersistedSession(options?: {
    projectId?: string | null;
    provider?: Provider;
    model?: string;
  }) {
    const response = await fetch("/api/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        projectId: options?.projectId ?? null,
        provider: options?.provider ?? provider,
        model: options?.model ?? model
      })
    });

    const data = await response.json();

    if (!response.ok || !isSessionPayload(data)) {
      throw new Error(data?.error ?? "Failed to create session.");
    }

    applySessionPayload(data);
    window.localStorage.setItem("workflow-session-id", data.session.id);
    return data;
  }

  async function ensureSessionForSend() {
    if (sessionId) {
      return {
        sessionId,
        provider,
        model
      };
    }

    setIsLoadingSession(true);

    try {
      const payload = await createPersistedSession({
        projectId: activeProjectId,
        provider,
        model
      });
      await refreshSessionList();
      return {
        sessionId: payload.session.id,
        provider: payload.session.selectedProvider,
        model: payload.session.selectedModel
      };
    } finally {
      setIsLoadingSession(false);
    }
  }

  function restoreColumnLayout() {
    try {
      const savedLayout = window.localStorage.getItem(columnLayoutStorageKey);
      if (!savedLayout) {
        return;
      }

      const parsed = JSON.parse(savedLayout) as Partial<typeof defaultColumnLayout>;
      setColumnLayout({
        sessions: clampNumber(parsed.sessions ?? defaultColumnLayout.sessions, minSessionsColumn, maxSessionsColumn),
        right: clampNumber(parsed.right ?? defaultColumnLayout.right, minRightColumn, maxRightColumn)
      });
    } catch {
      setColumnLayout(defaultColumnLayout);
    }
  }

  function startColumnResize(column: "sessions" | "right", event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const layoutElement = workspaceLayoutRef.current;
      if (!layoutElement) {
        return;
      }

      const rect = layoutElement.getBoundingClientRect();
      const availableWidth = rect.width;

      setColumnLayout((current) => {
        if (column === "sessions") {
          const nextSessions = moveEvent.clientX - rect.left;
          const maxByChat = availableWidth - current.right - minChatColumn;
          return {
            ...current,
            sessions: clampNumber(nextSessions, minSessionsColumn, Math.min(maxSessionsColumn, maxByChat))
          };
        }

        const nextRight = rect.right - moveEvent.clientX;
        const maxByChat = availableWidth - current.sessions - minChatColumn;
        return {
          ...current,
          right: clampNumber(nextRight, minRightColumn, Math.min(maxRightColumn, maxByChat))
        };
      });
    };

    const stopResize = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
  }

  async function restoreSession() {
    setIsLoadingSession(true);

    try {
      const savedSessionId = window.localStorage.getItem("workflow-session-id");
      const collections = await fetchCollections();
      applyCollections(collections);

      const nextSessionId =
        typeof savedSessionId === "string" && savedSessionId.length > 0
          ? collections.sessions.find((session) => session.id === savedSessionId)?.id ?? null
          : collections.sessions[0]?.id ?? null;

      if (!nextSessionId) {
        resetSessionState({
          provider,
          model
        });
        return;
      }

      const response = await fetch("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: nextSessionId,
          provider,
          model
        })
      });

      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        throw new Error(data?.error ?? "Failed to restore session.");
      }

      applySessionPayload(data);
      window.localStorage.setItem("workflow-session-id", data.session.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to restore session.";
      console.error(message);
    } finally {
      setIsLoadingSession(false);
    }
  }

  function applySessionPayload(payload: SessionPayload, options?: { progressMessages?: TimelineMessage[] }) {
    const restoredProgressMessages = options?.progressMessages
      ? options.progressMessages
      : buildHistoricalProgressMessages(payload.messages, payload.toolCalls);

    dismissedEditProposalIds.current = loadDismissedEditProposalIds(payload.session.id);
    setSessionId(payload.session.id);
    setProvider(payload.session.selectedProvider);
    setModel(payload.session.selectedModel);
    setWorkspacePath(payload.session.workspacePath);
    setEditMode(payload.session.editMode);
    setSessionSummary(payload.session.summary);
    setActiveProjectId(payload.session.projectId ?? null);
    setActiveWorkflowRunId(payload.session.activeRunId ?? null);
    setMessages(
      options?.progressMessages
        ? mergeServerMessagesWithProgress(payload.messages, restoredProgressMessages)
        : mergeServerMessagesWithHistoricalProgress(payload.messages, restoredProgressMessages)
    );
    setTasks(payload.tasks);
    setToolCalls(payload.toolCalls);
    setRunEvents(payload.runEvents);
    setLastUsage(payload.lastUsage);
    setTotalUsage(payload.totalUsage);
    setPendingEditApproval(resolvePendingEditApproval(payload.toolCalls, dismissedEditProposalIds.current));

    if (!options?.progressMessages) {
      setProgressEvents(
        restoredProgressMessages.map((message) => ({
          id: message.id.replace(/^progress-/, ""),
          content: message.content
        }))
      );
      setAgentStatus(null);
      seenProgressToolCallIds.current = new Set(payload.toolCalls.map((call) => call.id));
      runBaselineToolCallIds.current = new Set(payload.toolCalls.map((call) => call.id));
    }
  }

  async function createNewSession(projectId?: string | null) {
    openDraftSession(projectId);
  }

  async function deleteSessionById(targetSessionId: string) {
    if (!window.confirm("Delete this session and all of its messages, tasks, and tool logs?")) {
      return;
    }

    setIsLoadingSession(true);

    try {
      const response = await fetch("/api/session", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: targetSessionId
        })
      });

      const data: SessionListPayload & { error?: string } = await response.json();

      if (!response.ok) {
        throw new Error(data.error ?? "Failed to delete session.");
      }

      setRecentSessions(data.sessions);
      await refreshSessionList();

      if (targetSessionId !== sessionId) {
        return;
      }

      const nextSession = data.sessions[0];

      if (nextSession) {
        await resumeSession(nextSession.id);
      } else {
        resetSessionState({
          provider,
          model,
          workspacePath
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to delete session.";
      console.error(message);
    } finally {
      setIsLoadingSession(false);
    }
  }

  async function createProjectFromWorkspace() {
    const selectedWorkspacePath = await selectNativeWorkspaceFolder({
      prompt: "Choose a base folder for the new project"
    });

    if (!selectedWorkspacePath) {
      return;
    }

    const defaultName = selectedWorkspacePath.split("/").filter(Boolean).at(-1) ?? "New project";
    const name = window.prompt("Project name", defaultName)?.trim();

    if (!name) {
      return;
    }

    try {
      const response = await fetch("/api/project", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name,
          workspacePath: selectedWorkspacePath,
          defaultProvider: provider,
          defaultModel: model
        })
      });

      const data: ProjectListPayload & { project?: ProjectRecord; error?: string } = await response.json();

      if (!response.ok || !data.project) {
        throw new Error(data?.error ?? "Failed to create project.");
      }

      applyCollections({
        sessions: recentSessions,
        projects: data.projects,
        unassignedSessions: data.unassignedSessions
      });
      resetSessionState({
        projectId: data.project.id,
        provider: data.project.defaultProvider ?? provider,
        model:
          data.project.defaultModel ??
          (data.project.defaultProvider ? getDefaultModelForProvider(data.project.defaultProvider) : model),
        workspacePath: data.project.workspacePath,
        editMode: "read_only"
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create project.";
      console.error(message);
    }
  }

  async function deleteProjectById(targetProjectId: string) {
    if (!window.confirm("Delete this project and all chats inside it? This cannot be undone.")) {
      return;
    }

    try {
      const deletedProjectHasActiveSession =
        projects
          .find((project) => project.id === targetProjectId)
          ?.sessions.some((session) => session.id === sessionId) ?? false;
      const deletedActiveDraftProject = activeProjectId === targetProjectId && !sessionId;
      const response = await fetch("/api/project", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          projectId: targetProjectId
        })
      });

      const data: ProjectListPayload & { error?: string } = await response.json();

      if (!response.ok) {
        throw new Error(data.error ?? "Failed to delete project.");
      }

      setProjects(data.projects);
      setUnassignedSessions(data.unassignedSessions);

      const sessionResponse = await fetch("/api/session", {
        method: "GET"
      });

      if (sessionResponse.ok) {
        const sessionData: SessionListPayload = await sessionResponse.json();
        setRecentSessions(sessionData.sessions);

        if (deletedProjectHasActiveSession) {
          const nextSession = sessionData.sessions[0];

          if (nextSession) {
            await resumeSession(nextSession.id);
          } else {
            resetSessionState();
          }
        } else if (deletedActiveDraftProject) {
          resetSessionState();
        }
      } else if (deletedProjectHasActiveSession || deletedActiveDraftProject) {
        resetSessionState();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to delete project.";
      console.error(message);
    }
  }

  async function resumeSession(nextSessionId: string) {
    setIsLoadingSession(true);

    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: nextSessionId,
          provider,
          model
        })
      });

      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        throw new Error(data?.error ?? "Failed to resume session.");
      }

      applySessionPayload(data);
      window.localStorage.setItem("workflow-session-id", data.session.id);
      await refreshSessionList();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to resume session.";
      console.error(message);
    } finally {
      setIsLoadingSession(false);
    }
  }

  async function handleProviderChange(nextProvider: keyof typeof providerModels) {
    const nextModel = getDefaultModelForProvider(nextProvider);

    setProvider(nextProvider);
    setModel(nextModel);

    if (!sessionId) {
      return;
    }

    const response = await fetch("/api/session", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        sessionId,
        provider: nextProvider,
        model: nextModel
      })
    });

    if (response.ok) {
      const data: SessionPayload = await response.json();
      applySessionPayload(data);
      await refreshSessionList();
    }
  }

  async function handleModelChange(nextModel: string) {
    setModel(nextModel);

    if (!sessionId) {
      return;
    }

    const response = await fetch("/api/session", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        sessionId,
        provider,
        model: nextModel
      })
    });

    if (response.ok) {
      const data: SessionPayload = await response.json();
      applySessionPayload(data);
      await refreshSessionList();
    }
  }

  async function chooseWorkspaceFolder() {
    try {
      const selectedWorkspacePath = await selectNativeWorkspaceFolder({
        prompt: "Choose a workspace folder for this session"
      });

      if (!selectedWorkspacePath) {
        return;
      }

      if (!sessionId) {
        setWorkspacePath(selectedWorkspacePath);
        return;
      }

      const updateResponse = await fetch("/api/session", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId,
          workspacePath: selectedWorkspacePath
        })
      });

      const payload = await updateResponse.json();

      if (!updateResponse.ok || !isSessionPayload(payload)) {
        throw new Error(payload?.error ?? "Failed to update workspace.");
      }

      applySessionPayload(payload);
      await refreshSessionList();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to choose workspace folder.";
      console.error(message);
    }
  }

  async function selectNativeWorkspaceFolder(options?: { prompt?: string }) {
    const response = await fetch("/api/workspace/select-native", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: options?.prompt
      })
    });
    const data: { workspacePath?: string; error?: string } = await response.json();

    if (!response.ok || !data.workspacePath) {
      if (response.status === 400 && /user canceled|cancelled|cancel/i.test(data.error ?? "")) {
        return null;
      }

      throw new Error(data.error ?? "No folder was selected.");
    }

    return data.workspacePath;
  }

  async function updateEditMode(nextEditMode: EditMode) {
    setEditMode(nextEditMode);

    if (!sessionId) {
      return;
    }

    try {
      const response = await fetch("/api/session", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId,
          editMode: nextEditMode
        })
      });

      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        throw new Error(data?.error ?? "Failed to update edit mode.");
      }

      applySessionPayload(data);
      await refreshSessionList();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update edit mode.";
      console.error(message);
    }
  }

  async function sendMessage(options?: { allowFileEditsForRun?: boolean; contentOverride?: string }) {
    const content = (options?.contentOverride ?? input).trim();
    const queuedScreenshot = pendingScreenshot;
    const previousPendingProposalId = pendingEditApproval?.proposalToolCallId ?? null;

    if ((!content && !queuedScreenshot) || isSending) return;

    const activeSession = await ensureSessionForSend();

    if (!activeSession) {
      return;
    }

    const activeSessionId = activeSession.sessionId;
    const activeProvider = activeSession.provider;
    const activeModel = activeSession.model;
    const nextSequence = getNextMessageSequence(messages);

    const optimisticUserMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content,
      imageAttachment: queuedScreenshot,
      sequence: nextSequence,
      compacted: false,
      estimatedCostUsd: 0,
      createdAt: new Date().toISOString()
    };
    const outgoingMessages = [...messages, optimisticUserMessage]
      .filter((message): message is ChatMessage => message.role !== "progress")
      .map(({ role, content, imageAttachment }) => ({
        role,
        content,
        imageAttachment: imageAttachment ?? null
      }));

    if (!options?.contentOverride) {
      setInput("");
    }
    setPendingScreenshot(null);
    if (previousPendingProposalId && sessionId) {
      dismissedEditProposalIds.current.add(previousPendingProposalId);
      saveDismissedEditProposalId(sessionId, previousPendingProposalId);
    }
    setPendingEditApproval(null);
    setIsSending(true);
    setProgressEvents([]);
    agentStatusIndex.current = 0;
    const runId = crypto.randomUUID();
    activeRunId.current = runId;
    setAgentStatus(agentStatusMessages[agentStatusIndex.current]);
    runBaselineToolCallIds.current = new Set(toolCalls.map((call) => call.id));
    seenProgressToolCallIds.current = new Set(runBaselineToolCallIds.current);
    setMessages((current) => [...current, optimisticUserMessage]);

    const progressTimer = window.setInterval(() => {
      void refreshLiveProgress(activeSessionId, runId);
    }, 500);
    const statusTimer = window.setInterval(() => {
      if (activeRunId.current !== runId) {
        return;
      }

      agentStatusIndex.current = (agentStatusIndex.current + 1) % agentStatusMessages.length;
      setAgentStatus(agentStatusMessages[agentStatusIndex.current]);
    }, 1600);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: activeSessionId,
          provider: activeProvider,
          model: activeModel,
          messages: outgoingMessages,
          allowFileEditsForRun: options?.allowFileEditsForRun ?? false
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error ?? "The chat request failed.");
      }

      const payload = {
        session: data.session,
        messages: data.messages,
        tasks: data.tasks,
        toolCalls: data.toolCalls,
        runEvents: data.runEvents,
        lastUsage: data.usage ?? null,
        totalUsage: data.totalUsage
      };
      const progressMessages = buildProgressMessagesFromToolCalls(
        data.toolCalls,
        runBaselineToolCallIds.current
      );
      const editedInThisRun = hasSuccessfulToolCall(
        data.toolCalls,
        runBaselineToolCallIds.current,
        "replaceInFile"
      );
      const proposedEdit = findLatestSuccessfulToolCall(
        data.toolCalls,
        runBaselineToolCallIds.current,
        "proposeReplaceInFile"
      );

      setProgressEvents(
        progressMessages.map((message) => ({
          id: message.id.replace(/^progress-/, ""),
          content: message.content
        }))
      );
      applySessionPayload(payload, { progressMessages });
      if (!editedInThisRun && proposedEdit && !options?.allowFileEditsForRun && editMode !== "edit_enabled") {
        setPendingEditApproval({
          proposalToolCallId: proposedEdit.id
        });
      } else {
        setPendingEditApproval(null);
      }
      window.clearInterval(progressTimer);
      window.clearInterval(statusTimer);
      activeRunId.current = null;
      setAgentStatus(null);
      setIsSending(false);
      await refreshSessionList();
    } catch (error) {
      setPendingScreenshot(queuedScreenshot);
      await refreshSessionAfterFailedRun(activeSessionId, runBaselineToolCallIds.current);
      activeRunId.current = null;
      setAgentStatus(null);
      const message = error instanceof Error ? error.message : "Something went wrong.";
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `I could not reach the selected model yet. ${message}`,
          sequence: getNextMessageSequence(current),
          compacted: false,
          estimatedCostUsd: 0,
          createdAt: new Date().toISOString()
        }
      ]);
    } finally {
      window.clearInterval(progressTimer);
      window.clearInterval(statusTimer);
      activeRunId.current = null;
      setAgentStatus(null);
      setIsSending(false);
    }
  }

  async function approveFileEditsOnce() {
    const proposalToolCallId = pendingEditApproval?.proposalToolCallId;

    if (!proposalToolCallId) {
      return;
    }

    setPendingEditApproval(null);
    await applyProposedEdit(proposalToolCallId, false);
  }

  async function approveFileEditsAlways() {
    const proposalToolCallId = pendingEditApproval?.proposalToolCallId;

    if (!proposalToolCallId) {
      return;
    }

    setPendingEditApproval(null);
    await applyProposedEdit(proposalToolCallId, true);
  }

  function dismissFileEdits() {
    const proposalToolCallId = pendingEditApproval?.proposalToolCallId;

    if (proposalToolCallId) {
      dismissedEditProposalIds.current.add(proposalToolCallId);
      if (sessionId) {
        saveDismissedEditProposalId(sessionId, proposalToolCallId);
      }
    }

    setPendingEditApproval(null);
  }

  async function applyProposedEdit(proposalToolCallId: string, rememberEditMode: boolean) {
    if (!sessionId || isSending) {
      return;
    }

    setIsSending(true);
    setAgentStatus("Agent editing file...");
    runBaselineToolCallIds.current = new Set(toolCalls.map((call) => call.id));
    seenProgressToolCallIds.current = new Set(runBaselineToolCallIds.current);

    try {
      const response = await fetch("/api/workspace/apply-proposed-edit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId,
          proposalToolCallId,
          rememberEditMode
        })
      });
      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        throw new Error(data?.error ?? "Failed to apply proposed edit.");
      }

      const progressMessages = buildProgressMessagesFromToolCalls(
        data.toolCalls,
        runBaselineToolCallIds.current
      );
      setProgressEvents(
        progressMessages.map((message) => ({
          id: message.id.replace(/^progress-/, ""),
          content: message.content
        }))
      );
      setPendingEditApproval(null);
      applySessionPayload(data, { progressMessages });
      await refreshSessionList();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to apply proposed edit.";
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: message,
          sequence: getNextMessageSequence(current),
          compacted: false,
          estimatedCostUsd: 0,
          createdAt: new Date().toISOString()
        }
      ]);
    } finally {
      setAgentStatus(null);
      setIsSending(false);
    }
  }

  async function refreshSessionAfterFailedRun(activeSessionId: string, baselineIds: Set<string>) {
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: activeSessionId,
          provider,
          model
        })
      });
      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        return;
      }

      const progressMessages = buildProgressMessagesFromToolCalls(data.toolCalls, baselineIds);
      applySessionPayload(data, { progressMessages });
    } catch {
      // The visible error message below is enough if the session refresh also fails.
    }
  }

  async function refreshLiveProgress(activeSessionId: string, runId: string) {
    try {
      if (activeRunId.current !== runId) {
        return;
      }

      const response = await fetch("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sessionId: activeSessionId,
          provider,
          model
        })
      });

      const data = await response.json();

      if (!response.ok || !isSessionPayload(data)) {
        return;
      }

      if (activeRunId.current !== runId) {
        return;
      }

      setSessionSummary(data.session.summary);
      setActiveWorkflowRunId(data.session.activeRunId ?? null);
      setTasks(data.tasks);
      setToolCalls(data.toolCalls);
      setRunEvents(data.runEvents);
      appendProgressEvents(data.toolCalls, runId);
      setLastUsage(data.lastUsage);
      setTotalUsage(data.totalUsage);
    } catch {
      // Live progress is best-effort; the final response still refreshes the full payload.
    }
  }

  function appendProgressEvents(nextToolCalls: ToolCallRecord[], runId: string) {
    const unseenCalls = sortToolCallsBySequence(nextToolCalls)
      .filter((call) => !seenProgressToolCallIds.current.has(call.id));

    if (unseenCalls.length === 0) {
      return;
    }

    unseenCalls.forEach((call) => seenProgressToolCallIds.current.add(call.id));
    applyTaskPatchesFromToolCalls(unseenCalls);

    const newEvents = unseenCalls.flatMap((call) => {
      const content = formatProgressEvent(call);

      if (!content) {
        return [];
      }

      return [
        {
          id: call.id,
          content
        }
      ];
    });

    if (newEvents.length === 0) {
      return;
    }

    if (activeRunId.current === runId) {
      setAgentStatus(formatAgentStatus(unseenCalls[unseenCalls.length - 1]));
    }
    setProgressEvents((current) => [...current, ...newEvents]);
    setMessages((current) => [
      ...current,
      ...newEvents.map((event) => ({
        id: `progress-${event.id}`,
        role: "progress" as const,
        content: event.content,
        estimatedCostUsd: 0 as const,
        createdAt: new Date().toISOString()
      }))
    ]);
  }

  function applyTaskPatchesFromToolCalls(calls: ToolCallRecord[]) {
    const taskPatches = calls
      .filter((call) => call.status === "success")
      .map(readWorkflowTaskFromToolOutput)
      .filter((task): task is WorkflowTask => task !== null);

    if (taskPatches.length === 0) {
      return;
    }

    setTasks((current) => {
      const nextTasksById = new Map(current.map((task) => [task.id, task]));

      taskPatches.forEach((task) => {
        nextTasksById.set(task.id, task);
      });

      return Array.from(nextTasksById.values()).sort(
        (left, right) =>
          left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt)
      );
    });
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="app-header-copy">
          <h1 className="app-title">Agentic Workflow Planner</h1>
        </div>
        <div className="app-brand-mark" aria-label="Redspace logo">
          <Image
            src="/redspace-logo.png"
            alt="Redspace"
            width={320}
            height={320}
            className="app-brand-mark-image"
            priority
          />
        </div>
      </header>

      <section
        className="workspace"
        ref={workspaceLayoutRef}
        style={
          {
            "--sessions-column": `${columnLayout.sessions}px`,
            "--right-column": `${columnLayout.right}px`
          } as CSSProperties
        }
      >
        <SessionRail
          projects={projects}
          unassignedSessions={unassignedSessions}
          activeSessionId={sessionId}
          activeProjectId={activeProjectId}
        onCreateNew={(projectId) => void createNewSession(projectId)}
        onCreateProjectFromWorkspace={() => void createProjectFromWorkspace()}
        onResume={(nextSessionId) => void resumeSession(nextSessionId)}
        onDelete={(targetSessionId) => void deleteSessionById(targetSessionId)}
        onDeleteProject={(targetProjectId) => void deleteProjectById(targetProjectId)}
      />

        <div
          className="column-resizer"
          role="separator"
          aria-label="Resize recent sessions column"
          aria-orientation="vertical"
          onPointerDown={(event) => startColumnResize("sessions", event)}
        />

        <div className="center-stack">
          <section className="chat-panel" aria-label="Chat">
            <div className="messages">
              {messages.length === 0 ? (
                <div className="empty-state">
                  {isLoadingSession
                    ? "Restoring the latest session from SQLite..."
                    : "Start by describing what you want to build or inspect. The first useful behavior is making the agent ask clarifying questions before it creates a workflow plan."}
                </div>
              ) : (
                renderedTimeline.map((entry) =>
                  entry.kind === "progress" ? (
                    isRenderableProgressMessage(entry.message.content) ? (
                    <article
                      key={entry.message.id}
                      className="message message-assistant progress-message"
                    >
                      {entry.message.content}
                    </article>
                    ) : null
                  ) : (
                    <article
                      key={entry.message.id}
                      className={`message ${entry.message.role === "assistant" ? "message-assistant" : "message-user"}`}
                    >
                      <MessageContent
                        content={entry.message.content}
                        role={entry.message.role}
                        imageAttachment={entry.message.imageAttachment}
                      />
                      {entry.message.role === "assistant" &&
                      (entry.attachedTasks.length > 0 || entry.attachedProgress.length > 0) ? (
                        <WorkflowTracker
                          tasks={entry.attachedTasks}
                          progressMessages={entry.attachedProgress}
                          completedAt={entry.message.createdAt}
                        />
                      ) : null}
                    </article>
                  )
                )
              )}
              {isSending && currentRunTasks.length > 0 ? (
                <WorkflowTracker tasks={currentRunTasks} live />
              ) : null}
              {isSending && progressEvents.length === 0 ? (
                <article className="message message-assistant progress-message">
                  Working...
                </article>
              ) : null}
              {agentStatus ? (
                <article className="message message-assistant agent-status-message">
                  {agentStatus}
                </article>
              ) : null}
              {pendingEditApproval ? (
                <article className="message message-assistant edit-approval-card">
                  <div>
                    <strong>Apply workspace changes?</strong>
                    <p>
                      I can now apply the proposed file changes with the edit tool. This will be limited to
                      exact replacements and then verified by reading the file again.
                    </p>
                  </div>
                  <div className="approval-actions">
                    <button type="button" className="secondary-action" onClick={() => dismissFileEdits()}>
                      No
                    </button>
                    <button type="button" className="secondary-action" onClick={() => void approveFileEditsOnce()}>
                      Yes
                    </button>
                    <button type="button" className="send" onClick={() => void approveFileEditsAlways()}>
                      Yes, do not ask next time
                    </button>
                  </div>
                </article>
              ) : null}
            </div>

            <div className="composer">
              {pendingScreenshot ? (
                <div className="composer-screenshot-preview">
                  <figure>
                    <img src={pendingScreenshot.dataUrl} alt="Queued Roku screenshot" />
                  </figure>
                  <div className="composer-screenshot-meta">
                    <strong>Roku screenshot attached</strong>
                    <span>
                      {pendingScreenshot.width}x{pendingScreenshot.height}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setPendingScreenshot(null)}
                  >
                    Remove
                  </button>
                </div>
              ) : null}
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask the agent what to inspect or fix..."
              />
              <div className="composer-actions">
                <div className="composer-right">
                  <section className="composer-models" aria-label="Provider settings">
                    <select
                      value={provider}
                      onChange={(event) =>
                        handleProviderChange(event.target.value as keyof typeof providerModels)
                      }
                    >
                      <option value="openai">OpenAI</option>
                      <option value="gemini">Gemini</option>
                    </select>
                    <select value={model} onChange={(event) => void handleModelChange(event.target.value)}>
                      {providerModels[provider].map((modelName) => (
                        <option key={modelName} value={modelName}>
                          {getModelLabel(modelName)}
                        </option>
                      ))}
                    </select>
                  </section>
                  <button
                    className="send"
                    type="button"
                    onClick={() => void sendMessage()}
                    disabled={isSending || isLoadingSession || (!input.trim() && !pendingScreenshot)}
                  >
                    {isSending ? "Sending..." : "Send"}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div
          className="column-resizer"
          role="separator"
          aria-label="Resize right column"
          aria-orientation="vertical"
          onPointerDown={(event) => startColumnResize("right", event)}
        />

        <DebugPanel
          beforeContent={
            <RokuDevelopPanel
              sessionId={sessionId}
              onScreenshotCaptured={setPendingScreenshot}
              onVerificationPromptPrepared={mergePromptIntoComposer}
            />
          }
          afterContent={
            <a className="demo-ppt-entry" href="/demo-ppt">
              <span>Demo PPT</span>
              <strong>Open presentation</strong>
            </a>
          }
          sessionId={sessionId}
          provider={provider}
          model={model}
          workspacePath={workspacePath}
          sessionSummary={sessionSummary}
          lastUsage={lastUsage}
          totalUsage={totalUsage}
          tasks={tasks}
          toolCalls={toolCalls}
          runEvents={runEvents}
          onChooseWorkspaceFolder={() => void chooseWorkspaceFolder()}
        />
      </section>
    </main>
  );
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function emptyUsageTotals(): TokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedInputTokens: 0
  };
}

function hasSuccessfulToolCall(calls: ToolCallRecord[], baselineIds: Set<string>, toolName: string) {
  return calls.some(
    (call) => call.toolName === toolName && call.status === "success" && !baselineIds.has(call.id)
  );
}

function findLatestSuccessfulToolCall(
  calls: ToolCallRecord[],
  baselineIds: Set<string>,
  toolName: string
) {
  return sortToolCallsBySequence(calls)
    .filter(
      (call) =>
        call.toolName === toolName &&
        call.status === "success" &&
        !baselineIds.has(call.id) &&
        isReadyProposalCall(call)
    )
    .at(-1);
}

function resolvePendingEditApproval(
  calls: ToolCallRecord[],
  ignoredProposalIds: Set<string> = new Set()
): PendingEditApproval | null {
  const sortedCalls = sortToolCallsBySequence(calls);

  for (let index = sortedCalls.length - 1; index >= 0; index -= 1) {
    const call = sortedCalls[index];

    if (
      call.toolName !== "proposeReplaceInFile" ||
      call.status !== "success" ||
      !isReadyProposalCall(call) ||
      ignoredProposalIds.has(call.id)
    ) {
      continue;
    }

    const proposalOutput = parseToolJson(call.outputJson);
    const proposalPath = readString(proposalOutput, "path") ?? readString(parseToolJson(call.inputJson), "path");
    const newerReplaceCall = sortedCalls
      .slice(index + 1)
      .some(
        (candidate) =>
          candidate.toolName === "replaceInFile" &&
          candidate.status === "success" &&
          sameEditedPath(candidate, proposalPath)
      );

    if (newerReplaceCall) {
      continue;
    }

    return {
      proposalToolCallId: call.id
    };
  }

  return null;
}

function loadDismissedEditProposalIds(sessionId: string) {
  if (typeof window === "undefined") {
    return new Set<string>();
  }

  try {
    const raw = window.sessionStorage.getItem(getDismissedEditApprovalStorageKey(sessionId));
    if (!raw) {
      return new Set<string>();
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return new Set<string>();
    }

    return new Set(parsed.filter((value): value is string => typeof value === "string" && value.length > 0));
  } catch {
    return new Set<string>();
  }
}

function saveDismissedEditProposalId(sessionId: string, proposalToolCallId: string) {
  if (typeof window === "undefined") {
    return;
  }

  const key = getDismissedEditApprovalStorageKey(sessionId);
  const nextIds = loadDismissedEditProposalIds(sessionId);
  nextIds.add(proposalToolCallId);
  window.sessionStorage.setItem(key, JSON.stringify([...nextIds]));
}

function getDismissedEditApprovalStorageKey(sessionId: string) {
  return `dismissed-edit-proposals:${sessionId}`;
}

function sameEditedPath(call: ToolCallRecord, targetPath: string | null) {
  if (!targetPath) {
    return false;
  }

  const output = parseToolJson(call.outputJson);
  const input = parseToolJson(call.inputJson);
  const candidatePath = readString(output, "path") ?? readString(input, "path");

  return candidatePath === targetPath;
}

function isReadyProposalCall(call: ToolCallRecord) {
  if (call.toolName !== "proposeReplaceInFile") {
    return true;
  }

  const output = parseToolJson(call.outputJson);
  return readString(output, "status") === "ready";
}

function formatProgressEvent(call: ToolCallRecord) {
  if (call.status !== "success") {
    if (call.toolName === "replaceInFile") {
      return `Edit failed: ${call.errorMessage ?? "File update did not complete."}`;
    }

    return `Tool failed: ${call.toolName}${call.errorMessage ? ` - ${call.errorMessage}` : ""}`;
  }

  const input = parseToolJson(call.inputJson);
  const output = parseToolJson(call.outputJson);

  if (call.toolName === "createTask") {
    return `Started step: ${readString(input, "title") ?? "Untitled step"}`;
  }

  if (call.toolName === "updateTaskStatus") {
    return `Updated step status: ${readString(input, "status") ?? "unknown"}`;
  }

  if (call.toolName === "completeTask") {
    const inputNotes = readString(input, "executionNotes");
    const outputNotes = readString(output, "executionNotes");

    if (inputNotes && outputNotes && inputNotes !== outputNotes) {
      return null;
    }

    return `Completed step: ${readString(output, "title") ?? readString(input, "executionNotes") ?? "Step completed."}`;
  }

  if (call.toolName === "saveSummary") {
    return `Saved checkpoint: ${readString(input, "summary") ?? "Summary saved."}`;
  }

  if (call.toolName === "listFiles") {
    return `Inspected workspace files: ${readWorkspaceOutputCount(output, "files")} file(s) found`;
  }

  if (call.toolName === "findFiles") {
    return `Located files for: ${readString(input, "query") ?? "filename"} (${readWorkspaceOutputCount(output, "matches")} match(es))`;
  }

  if (call.toolName === "readFile") {
    return `Read file: ${readString(output, "path") ?? readString(input, "path") ?? "workspace file"}`;
  }

  if (call.toolName === "searchFiles") {
    return `Searched files for: ${readString(input, "query") ?? "query"} (${readWorkspaceOutputCount(output, "matches")} match(es))`;
  }

  if (call.toolName === "replaceInFile") {
    const path = readString(output, "path") ?? readString(input, "path") ?? "workspace file";
    const bytesBefore = readNumber(output, "bytesBefore");
    const bytesAfter = readNumber(output, "bytesAfter");
    const byteSummary =
      typeof bytesBefore === "number" && typeof bytesAfter === "number"
        ? ` (${bytesBefore} bytes -> ${bytesAfter} bytes)`
        : "";

    return `Edited 1 file${byteSummary}\n${path}\n+1 -1`;
  }

  if (call.toolName === "proposeReplaceInFile") {
    const path = readString(output, "path") ?? readString(input, "path") ?? "workspace file";
    const status = readString(output, "status") ?? "unknown";

    if (status !== "ready") {
      const reason = readString(output, "reason") ?? "No approval-ready edit was created.";
      return `No edit proposal ready\n${path}\n${reason}`;
    }

    return `Prepared edit proposal\n${path}\nPending approval`;
  }

  return `Tool call: ${call.toolName} (${call.status})`;
}

function formatAgentStatus(call: ToolCallRecord) {
  if (call.toolName === "createTask") {
    return "Agent planning...";
  }

  if (call.toolName === "updateTaskStatus") {
    return "Agent thinking...";
  }

  if (call.toolName === "completeTask") {
    return "Agent implementing...";
  }

  if (call.toolName === "saveSummary") {
    return "Agent summarizing...";
  }

  if (
    call.toolName === "listFiles" ||
    call.toolName === "findFiles" ||
    call.toolName === "readFile" ||
    call.toolName === "searchFiles"
  ) {
    return "Agent inspecting workspace...";
  }

  if (call.toolName === "replaceInFile") {
    return "Agent editing file...";
  }

  return "Agent working...";
}

function buildProgressMessagesFromToolCalls(
  calls: ToolCallRecord[],
  baselineIds: Set<string>
): TimelineMessage[] {
  return sortToolCallsBySequence(calls)
    .filter((call) => !baselineIds.has(call.id))
    .flatMap((call) => {
      const content = formatProgressEvent(call);

      if (!content) {
        return [];
      }

      return [
        {
          id: `progress-${call.id}`,
          role: "progress" as const,
          content,
          estimatedCostUsd: 0 as const,
          createdAt: call.createdAt
        }
      ];
    });
}

function buildRenderedTimeline(messages: TimelineMessage[], tasks: WorkflowTask[]): RenderedTimelineEntry[] {
  const rendered: RenderedTimelineEntry[] = [];
  let pendingProgress: Array<Extract<TimelineMessage, { role: "progress" }>> = [];
  const tasksByRunId = new Map<string, WorkflowTask[]>();

  tasks.forEach((task) => {
    if (!task.runId) {
      return;
    }

    const bucket = tasksByRunId.get(task.runId) ?? [];
    bucket.push(task);
    tasksByRunId.set(task.runId, bucket);
  });

  for (const bucket of tasksByRunId.values()) {
    bucket.sort((left, right) => left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt));
  }

  for (const message of messages) {
    if (message.role === "progress") {
      pendingProgress.push(message);
      continue;
    }

    rendered.push({
      kind: "message",
      message,
      attachedProgress: message.role === "assistant" ? pendingProgress : [],
      attachedTasks:
        message.role === "assistant" && message.runId ? tasksByRunId.get(message.runId) ?? [] : []
    });
    pendingProgress = [];
  }

  if (pendingProgress.length > 0) {
    rendered.push(
      ...pendingProgress.map((message) => ({
        kind: "progress" as const,
        message
      }))
    );
  }

  return rendered;
}

function formatWorklogSummary(
  progressMessages: Array<Extract<TimelineMessage, { role: "progress" }>>,
  completedAt?: string
) {
  const firstTimestamp = parseTimestamp(progressMessages[0]?.createdAt ?? "", Date.now());
  const progressLastTimestamp = parseTimestamp(
    progressMessages[progressMessages.length - 1]?.createdAt ?? "",
    firstTimestamp
  );
  const completedTimestamp = parseTimestamp(completedAt ?? "", progressLastTimestamp);
  const lastTimestamp = Math.max(progressLastTimestamp, completedTimestamp);
  const durationSeconds = Math.max(Math.round((lastTimestamp - firstTimestamp) / 1000), 1);

  return `Worked for ${formatDuration(durationSeconds)}`;
}

function buildWorklogUpdates(
  tasks: WorkflowTask[],
  progressMessages: Array<Extract<TimelineMessage, { role: "progress" }>>
): WorklogUpdate[] {
  const sortedTasks = [...tasks].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt)
  );
  const groupedEventRanges = findTaskEventRanges(sortedTasks, progressMessages);
  const updates: WorklogUpdate[] = [];

  groupedEventRanges.forEach((range, index) => {
    const task = sortedTasks[index];
    const body = describeWorklogTask(task);
    const activitySummary = summarizeWorklogActivity(range.events);

    if (!body && !activitySummary) {
      return;
    }

    updates.push({
      id: task.id,
      body: body ?? task.title,
      activitySummary,
      accent: "default"
    });
  });

  const coveredEventIds = new Set(groupedEventRanges.flatMap((range) => range.events.map((event) => event.id)));
  const trailingEvents = progressMessages.filter((message) => !coveredEventIds.has(message.id));
  const proposalUpdates = buildStandaloneWorklogUpdates(trailingEvents);

  if (updates.length === 0 && proposalUpdates.length === 0) {
    const fallbackSummary = summarizeWorklogActivity(progressMessages);

    if (!fallbackSummary) {
      return [];
    }

    return [
      {
        id: "worklog-summary",
        body: "The agent worked through the request and recorded the main activity below.",
        activitySummary: fallbackSummary,
        accent: "default"
      }
    ];
  }

  return [...updates, ...proposalUpdates];
}

function WorkflowTracker({ tasks, progressMessages = [], completedAt, live = false }: WorkflowTrackerProps) {
  if (tasks.length === 0 && progressMessages.length === 0) {
    return null;
  }

  const sortedTasks = [...tasks].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt)
  );
  const doneCount = sortedTasks.filter((task) => task.status === "done").length;
  const activeTask = sortedTasks.find((task) => task.status === "in_progress") ?? null;
  const sessionSummary = `${formatWorklogSummary(progressMessages, completedAt)} session`;
  const proposalUpdates = buildStandaloneWorklogUpdates(progressMessages);

  const taskList = sortedTasks.length > 0 ? (
    <ol className="workflow-tracker-list">
      {sortedTasks.map((task) => {
        const detailRows = getTaskDetailRows(task);
        const hasDetails = detailRows.length > 0;
        const rowContent = (
          <div className="workflow-tracker-step-row">
            <span className={`workflow-tracker-step-badge workflow-tracker-step-badge-${task.status}`}>
              {formatTaskStatusLabel(task.status)}
            </span>
            <div className="workflow-tracker-step-copy">
              <p className="workflow-tracker-step-title">{task.title}</p>
            </div>
          </div>
        );

        return (
          <li
            key={task.id}
            className={`workflow-tracker-step workflow-tracker-step-${task.status}${
              hasDetails ? " workflow-tracker-step-expandable" : ""
            }`}
          >
            {hasDetails ? (
              <details open={live && task.status === "in_progress"}>
                <summary>{rowContent}</summary>
                <div className="workflow-tracker-step-details">
                  {detailRows.map((detail) => (
                    <div key={detail.label} className="workflow-tracker-step-detail">
                      <span className="workflow-tracker-step-detail-label">{detail.label}</span>
                      {Array.isArray(detail.value) ? (
                        <ul className="workflow-tracker-step-detail-list">
                          {detail.value.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      ) : (
                        <p>{detail.value}</p>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            ) : (
              rowContent
            )}
          </li>
        );
      })}
    </ol>
  ) : null;

  return (
    <section className={`workflow-tracker${live ? " workflow-tracker-live" : ""}`}>
      {live ? (
        <>
          <div className="workflow-tracker-header">
            <div>
              <span className="workflow-tracker-eyebrow">Current workflow</span>
              <h3 className="workflow-tracker-title">
                {doneCount} of {sortedTasks.length} steps completed
              </h3>
            </div>
            {activeTask ? (
              <span className="workflow-tracker-current">In progress: {activeTask.title}</span>
            ) : (
              <span className="workflow-tracker-current">All recorded steps finished</span>
            )}
          </div>
          {taskList}
        </>
      ) : (
        <details className="workflow-session">
          <summary>
            <span>{sessionSummary}</span>
          </summary>
          <div className="workflow-session-body">
            <div className="workflow-tracker-header">
              <div>
                <span className="workflow-tracker-eyebrow">Workflow recap</span>
                <h3 className="workflow-tracker-title">
                  {doneCount} of {sortedTasks.length} steps completed
                </h3>
              </div>
              {activeTask ? (
                <span className="workflow-tracker-current">In progress: {activeTask.title}</span>
              ) : (
                <span className="workflow-tracker-current">All recorded steps finished</span>
              )}
            </div>
            {taskList}
            {proposalUpdates.length > 0 ? (
              <div className="message-worklog-body">
                {proposalUpdates.map((update) => (
                  <div
                    key={update.id}
                    className={`message-worklog-update ${
                      update.accent === "proposal" ? "message-worklog-update-proposal" : ""
                    }`}
                  >
                    <p>{update.body}</p>
                    {update.activitySummary ? (
                      <span className="message-worklog-activity">{update.activitySummary}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </details>
      )}
    </section>
  );
}

function findTaskEventRanges(
  tasks: WorkflowTask[],
  progressMessages: Array<Extract<TimelineMessage, { role: "progress" }>>
) {
  const startIndexes = tasks.map((task) =>
    progressMessages.findIndex((message) => message.content === `Started step: ${task.title}`)
  );

  return tasks.map((_, index) => {
    const matchedStartIndex = startIndexes[index];
    const startIndex = matchedStartIndex >= 0 ? matchedStartIndex : index === 0 ? 0 : startIndexes[index - 1] + 1;
    const nextMatchedStartIndex = startIndexes.slice(index + 1).find((value) => value >= 0);
    const endIndex = nextMatchedStartIndex ?? progressMessages.length;

    return {
      events: progressMessages.slice(Math.max(startIndex, 0), endIndex)
    };
  });
}

function describeWorklogTask(task: WorkflowTask) {
  if (task.description) {
    return task.description;
  }

  if (task.executionNotes && !task.executionNotes.startsWith("Completed before starting the next step:")) {
    return task.executionNotes;
  }

  return task.title;
}

function getTaskDetailRows(task: WorkflowTask) {
  const details: Array<{ label: string; value: string | string[] }> = [];

  if (task.description) {
    details.push({ label: "Description", value: task.description });
  }

  if (task.acceptanceCriteria.length > 0) {
    details.push({ label: "Acceptance criteria", value: task.acceptanceCriteria });
  }

  if (task.executionNotes && !task.executionNotes.startsWith("Completed before starting the next step:")) {
    details.push({ label: "Notes", value: task.executionNotes });
  }

  if (task.verificationResult) {
    details.push({ label: "Verification", value: task.verificationResult });
  }

  if (task.blockedReason) {
    details.push({ label: "Blocked reason", value: task.blockedReason });
  }

  return details;
}

function formatTaskStatusLabel(status: WorkflowTask["status"]) {
  if (status === "done") {
    return "Done";
  }

  if (status === "in_progress") {
    return "Now";
  }

  return "Next";
}

function isTaskLifecycleProgressMessage(content: string) {
  return (
    content.startsWith("Started step:") ||
    content.startsWith("Completed step:") ||
    content.startsWith("Updated step status:")
  );
}

function isRenderableProgressMessage(content: string) {
  return !isTaskLifecycleProgressMessage(content);
}

function buildStandaloneWorklogUpdates(
  progressMessages: Array<Extract<TimelineMessage, { role: "progress" }>>
): WorklogUpdate[] {
  const proposalEvents = progressMessages.filter((message) => message.content.startsWith("Prepared edit proposal"));

  return proposalEvents.map((message) => {
    const lines = message.content.split("\n").map((line) => line.trim()).filter(Boolean);
    const path = lines[1];

    return {
      id: message.id,
      body: path
        ? `Prepared an edit proposal for ${path}.`
        : "Prepared an edit proposal for review.",
      activitySummary: summarizeWorklogActivity([message]),
      accent: "proposal"
    };
  });
}

function summarizeWorklogActivity(progressMessages: Array<Extract<TimelineMessage, { role: "progress" }>>) {
  let lists = 0;
  let searches = 0;
  let fileReads = 0;
  let edits = 0;
  let proposals = 0;
  let failures = 0;

  progressMessages.forEach((message) => {
    if (message.content.startsWith("Inspected workspace files:")) {
      lists += 1;
      return;
    }

    if (
      message.content.startsWith("Located files for:") ||
      message.content.startsWith("Searched files for:")
    ) {
      searches += 1;
      return;
    }

    if (message.content.startsWith("Read file:")) {
      fileReads += 1;
      return;
    }

    if (message.content.startsWith("Edited 1 file")) {
      edits += 1;
      return;
    }

    if (message.content.startsWith("Prepared edit proposal")) {
      proposals += 1;
      return;
    }

    if (message.content.startsWith("Tool failed:") || message.content.startsWith("Edit failed:")) {
      failures += 1;
    }
  });

  const segments: string[] = [];
  const exploredBits: string[] = [];

  if (lists > 0) {
    exploredBits.push(formatCount(lists, "list"));
  }

  if (searches > 0) {
    exploredBits.push(formatCount(searches, "search"));
  }

  if (exploredBits.length > 0) {
    segments.push(`Explored ${exploredBits.join(", ")}`);
  }

  if (fileReads > 0) {
    segments.push(`Read ${formatCount(fileReads, "file")}`);
  }

  if (edits > 0) {
    segments.push(`Edited ${formatCount(edits, "file")}`);
  }

  if (proposals > 0) {
    segments.push(`Prepared ${formatCount(proposals, "edit proposal")}`);
  }

  if (failures > 0) {
    segments.push(`${formatCount(failures, "tool failure")}`);
  }

  return segments.length > 0 ? segments.join(", ") : null;
}

function formatCount(count: number, singular: string) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function formatDuration(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes <= 0) {
    return `${seconds}s`;
  }

  return `${minutes}m ${seconds}s`;
}

function mergeServerMessagesWithProgress(
  serverMessages: ChatMessage[],
  progressMessages: TimelineMessage[]
): TimelineMessage[] {
  if (progressMessages.length === 0) {
    return serverMessages;
  }

  const lastAssistantIndex = [...serverMessages]
    .map((message, index) => ({ message, index }))
    .reverse()
    .find(({ message }) => message.role === "assistant")?.index;

  if (typeof lastAssistantIndex !== "number") {
    return [...serverMessages, ...progressMessages];
  }

  const merged: TimelineMessage[] = [];

  serverMessages.forEach((serverMessage, index) => {
    if (index === lastAssistantIndex) {
      merged.push(...progressMessages);
    }

    merged.push(serverMessage);
  });

  return merged;
}

function buildHistoricalProgressMessages(
  serverMessages: ChatMessage[],
  calls: ToolCallRecord[]
): TimelineMessage[] {
  const progressMessages: TimelineMessage[] = [];
  const sortedCalls = sortToolCallsBySequence(calls);
  let callIndex = 0;
  let previousAssistantTime = Number.NEGATIVE_INFINITY;

  for (const message of serverMessages) {
    if (message.role !== "assistant") {
      continue;
    }

    const assistantTime = parseTimestamp(message.createdAt, Number.POSITIVE_INFINITY);

    while (callIndex < sortedCalls.length) {
      const call = sortedCalls[callIndex];
      const callTime = parseTimestamp(call.createdAt, 0);

      if (callTime <= previousAssistantTime) {
        callIndex += 1;
        continue;
      }

      if (callTime > assistantTime) {
        break;
      }

      const content = formatProgressEvent(call);

      if (content) {
        progressMessages.push({
          id: `progress-${call.id}`,
          role: "progress",
          content,
          estimatedCostUsd: 0,
          createdAt: call.createdAt
        });
      }

      callIndex += 1;
    }

    previousAssistantTime = assistantTime;
  }

  while (callIndex < sortedCalls.length) {
    const call = sortedCalls[callIndex];
    const content = formatProgressEvent(call);

    if (content) {
      progressMessages.push({
        id: `progress-${call.id}`,
        role: "progress",
        content,
        estimatedCostUsd: 0,
        createdAt: call.createdAt
      });
    }

    callIndex += 1;
  }

  return progressMessages;
}

function mergeServerMessagesWithHistoricalProgress(
  serverMessages: ChatMessage[],
  progressMessages: TimelineMessage[]
): TimelineMessage[] {
  const merged: TimelineMessage[] = [];
  const pendingProgressMessages = [...progressMessages];

  for (const serverMessage of serverMessages) {
    if (serverMessage.role === "assistant") {
      const assistantTime = parseTimestamp(serverMessage.createdAt, Number.POSITIVE_INFINITY);
      const matchingProgressMessages: TimelineMessage[] = [];

      while (pendingProgressMessages.length > 0) {
        const progressTime = parseTimestamp(pendingProgressMessages[0].createdAt, 0);

        if (progressTime > assistantTime) {
          break;
        }

        matchingProgressMessages.push(pendingProgressMessages.shift() as TimelineMessage);
      }

      merged.push(...matchingProgressMessages);
    }

    merged.push(serverMessage);
  }

  if (pendingProgressMessages.length > 0) {
    merged.push(...pendingProgressMessages);
  }

  return merged;
}

function parseTimestamp(value: string, fallback: number) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? fallback : timestamp;
}

function sortToolCallsBySequence(calls: ToolCallRecord[]) {
  return [...calls].sort((left, right) => left.sequence - right.sequence);
}

function getNextMessageSequence(messages: TimelineMessage[]) {
  const lastSequence = messages.reduce((maxSequence, message) => {
    if (message.role === "progress") {
      return maxSequence;
    }

    return Math.max(maxSequence, message.sequence);
  }, 0);

  return lastSequence + 1;
}

function parseToolJson(value: string | null): unknown {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function readString(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}

function readNumber(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "number" ? candidate : null;
}

function readStringArray(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return [];
  }

  const candidate = (value as Record<string, unknown>)[key];
  return Array.isArray(candidate)
    ? candidate.filter((item): item is string => typeof item === "string")
    : [];
}

function readWorkspaceOutputCount(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return 0;
  }

  const candidate = (value as Record<string, unknown>)[key];
  return Array.isArray(candidate) ? candidate.length : 0;
}

function readWorkflowTaskFromToolOutput(call: ToolCallRecord): WorkflowTask | null {
  const output = parseToolJson(call.outputJson);
  const id = readString(output, "id");
  const sessionId = readString(output, "sessionId");
  const title = readString(output, "title");
  const status = readString(output, "status");
  const sortOrder = readNumber(output, "sortOrder");
  const createdAt = readString(output, "createdAt");
  const updatedAt = readString(output, "updatedAt");

  if (
    !id ||
    !sessionId ||
    !title ||
    !isWorkflowTaskStatus(status) ||
    typeof sortOrder !== "number" ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }

  return {
    id,
    sessionId,
    runId: readNullableString(output, "runId"),
    title,
    description: readNullableString(output, "description"),
    status,
    sortOrder,
    dependsOnTaskIds: readStringArray(output, "dependsOnTaskIds"),
    acceptanceCriteria: readStringArray(output, "acceptanceCriteria"),
    executionNotes: readNullableString(output, "executionNotes"),
    verificationResult: readNullableString(output, "verificationResult"),
    blockedReason: readNullableString(output, "blockedReason"),
    createdAt,
    updatedAt
  };
}

function readNullableString(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" ? candidate : null;
}

function isWorkflowTaskStatus(value: string | null): value is WorkflowTask["status"] {
  return value === "todo" || value === "in_progress" || value === "done";
}

function isSessionPayload(value: unknown): value is SessionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<SessionPayload>;

  return (
    !!candidate.session &&
    typeof candidate.session.id === "string" &&
    Array.isArray(candidate.messages) &&
    Array.isArray(candidate.tasks) &&
    Array.isArray(candidate.toolCalls) &&
    Array.isArray(candidate.runEvents) &&
    !!candidate.totalUsage
  );
}
