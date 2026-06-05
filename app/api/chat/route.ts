import { errorResponse, parseJsonRequest } from "@/lib/api/http";
import {
  appendRunEvent,
  findProjectColdMemory,
  getProjectForSession,
  getSessionPayload,
  persistAssistantMessage,
  startRun,
  updateRunStatus
} from "@/lib/db";
import { completeTaskTool, createTaskTool, proposeReplaceInFileTool } from "@/lib/workflow-core";
import { buildMcpWorkflowTools } from "@/lib/mcp-workflow-tools";
import { consolidateProjectHotMemory } from "@/lib/project-memory-consolidation";
import {
  compactSessionIfNeeded,
  SESSION_RAW_MESSAGE_LIMIT
} from "@/lib/session-compaction";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { generateText, stepCountIs } from "ai";
import { readFileSync } from "fs";
import { join } from "path";
import { z } from "zod";
import type { ChatMessage, ImageAttachment, MemoryDebugInfo, ProjectRecord, TokenUsage, ToolCallRecord } from "@/lib/types";

export const runtime = "nodejs";

const workflowSystemPrompt = readFileSync(join(process.cwd(), "prompts", "workflow-agent.md"), "utf8");
const plainChatSystemPrompt = readFileSync(join(process.cwd(), "prompts", "plain-chat-agent.md"), "utf8");
const finalAnswerPrompt = readFileSync(join(process.cwd(), "prompts", "final-answer.md"), "utf8");

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  imageAttachment: z
    .object({
      source: z.literal("roku_screenshot"),
      dataUrl: z.string().min(1),
      mimeType: z.string().min(1),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      createdAt: z.string().min(1)
    })
    .nullable()
    .optional()
});

const requestSchema = z.object({
  sessionId: z.string().min(1),
  provider: z.enum(["openai", "gemini"]),
  model: z.string().min(1),
  messages: z.array(messageSchema).min(1),
  allowFileEditsForRun: z.boolean().optional().default(false)
});

function getModel(provider: "openai" | "gemini", model: string) {
  if (provider === "openai") {
    return openai(model);
  }

  return google(model);
}

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, requestSchema, {
    invalidMessage: "Invalid chat request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  const { sessionId, provider, model, messages } = parsed.data;
  const allowFileEditsForRun = parsed.data.allowFileEditsForRun ?? false;
  const userMessage = messages.at(-1);

  if (!userMessage || userMessage.role !== "user") {
    return errorResponse("The last message must be from the user.");
  }

  const effectiveUserContent = userMessage.content;
  const startedRun = startRun({
    sessionId,
    provider,
    model,
    triggerUserContent: userMessage.content,
    originalUserContent: effectiveUserContent,
    imageAttachment: userMessage.imageAttachment ?? null,
    parentRunId: null
  });
  const runId = startedRun.run.id;
  let failureStage: "planning" | "tool_execution" | "final_answer" | "persistence" = "planning";

  try {
    let sessionPayload = getSessionPayload(sessionId);
    let activeProject = getProjectForSession(sessionId);
    let hotMemory = activeProject
      ? {
          hotMemory: activeProject.hotMemory,
          projectUserMemory: activeProject.projectUserMemory
        }
      : null;
    const coldMemory = activeProject
      ? resolveColdMemory({
          project: activeProject,
          userRequest: effectiveUserContent,
          messageCount: sessionPayload.messages.length,
          excludeSessionId: sessionId
        })
      : emptyColdMemoryDebug(effectiveUserContent, "No active project.");
    const allowFileEdits = sessionPayload.session.editMode === "edit_enabled" || allowFileEditsForRun;
    const shouldUseWorkflow = shouldUseWorkflowAgent({
      userRequest: effectiveUserContent,
      allowFileEdits,
      messageCount: sessionPayload.messages.length,
      hasImageAttachment: Boolean(userMessage.imageAttachment)
    });
    const systemPromptWithMemory = buildSystemPrompt({
      basePrompt: shouldUseWorkflow ? workflowSystemPrompt : plainChatSystemPrompt,
      allowFileEdits,
      project: activeProject,
      sessionSummary: sessionPayload.session.summary,
      hotMemory,
      coldMemory
    });
    const conversationWindow = buildConversationWindow(sessionPayload.messages);
    const initialModelMessages = buildModelMessages(conversationWindow);
    updateRunStatus(sessionId, runId, "planning", {
      eventType: "run_started",
      eventPayload: {
        effectiveUserContent
      }
    });

    let assistantContent = "";
    let usage = emptyUsage();
    let finishReason: string | undefined;

    appendRunEvent(
      sessionId,
      runId,
      "prompt_assembled",
      buildPromptSnapshotPayload({
        phase: "initial",
        provider,
        model,
        shouldUseWorkflow,
        allowFileEdits,
        systemPrompt: systemPromptWithMemory,
        messages: initialModelMessages,
        rawMessageCount: conversationWindow.length,
        userRequest: effectiveUserContent,
        memoryDebug: {
          projectId: activeProject?.id ?? null,
          hasSessionSummary: Boolean(sessionPayload.session.summary),
          coldMemoryTriggered: coldMemory.triggered,
          coldMemoryHitCount: coldMemory.hitCount
        }
      })
    );

    if (shouldUseWorkflow) {
      const workflowMcp = await buildMcpWorkflowTools(sessionId, { allowFileEdits });
      const result = await generateText({
        model: getModel(provider, model),
        tools: workflowMcp.tools,
        prepareStep: ({ stepNumber }) =>
          stepNumber === 0
            ? {
                toolChoice: "required",
                activeTools: ["createTask"]
              }
            : undefined,
        stopWhen: stepCountIs(6),
        abortSignal: AbortSignal.timeout(45000),
        system: systemPromptWithMemory,
        messages: initialModelMessages
      }).finally(() => workflowMcp.close());

      let draftContent = result.text.trim().length > 0 ? result.text : buildFallbackAssistantMessage(sessionId);
      failureStage = "final_answer";
      updateRunStatus(sessionId, runId, "finalizing", {
        eventType: "workflow_tools_completed",
        eventPayload: {
          draftLength: draftContent.length
        }
      });

      await ensureReviewWorkflowTasks(sessionId, runId, effectiveUserContent);
      let progressPayload = getSessionPayload(sessionId);
      let runTasks = progressPayload.tasks.filter((task) => task.runId === runId);
      let runToolCalls = progressPayload.toolCalls.filter((call) => call.runId === runId);

      let proposalPassUsage = emptyUsage();

      if (
        shouldForceEditProposal({
          userRequest: effectiveUserContent,
          allowFileEdits,
          toolCalls: runToolCalls
        })
      ) {
        const proposalMcp = await buildMcpWorkflowTools(sessionId, { allowFileEdits });
        const proposalMessages = [
          {
            role: "user" as const,
            content: buildEditProposalFallbackInput({
              userRequest: effectiveUserContent,
              draftContent,
              toolCalls: runToolCalls
            })
          }
        ];
        appendRunEvent(
          sessionId,
          runId,
          "prompt_assembled",
          buildPromptSnapshotPayload({
            phase: "proposal_pass",
            provider,
            model,
            shouldUseWorkflow: true,
            allowFileEdits,
            systemPrompt: [
              systemPromptWithMemory,
              "",
              "You are preparing an approval-ready exact edit proposal.",
              "If the user request is a focused UI or code tweak and the inspected file evidence is sufficient, call `proposeReplaceInFile` exactly once.",
              "Use a unique exact snippet from the inspected file. Prefer a whole XML element or a multi-line snippet instead of a repeated attribute.",
              "Do not continue with general explanation in this pass."
            ].join("\n"),
            messages: proposalMessages,
            rawMessageCount: proposalMessages.length,
            userRequest: effectiveUserContent,
            memoryDebug: {
              projectId: activeProject?.id ?? null,
              hasSessionSummary: Boolean(sessionPayload.session.summary),
              coldMemoryTriggered: coldMemory.triggered,
              coldMemoryHitCount: coldMemory.hitCount
            }
          })
        );
        const proposalResult = await generateText({
          model: getModel(provider, model),
          tools: proposalMcp.tools,
          prepareStep: ({ stepNumber }) =>
            stepNumber === 0
              ? {
                  toolChoice: "required",
                  activeTools: ["proposeReplaceInFile"]
                }
              : undefined,
          stopWhen: stepCountIs(1),
          abortSignal: AbortSignal.timeout(20000),
          system: [
            systemPromptWithMemory,
            "",
            "You are preparing an approval-ready exact edit proposal.",
            "If the user request is a focused UI or code tweak and the inspected file evidence is sufficient, call `proposeReplaceInFile` exactly once.",
            "Use a unique exact snippet from the inspected file. Prefer a whole XML element or a multi-line snippet instead of a repeated attribute.",
            "Do not continue with general explanation in this pass."
          ].join("\n"),
          messages: proposalMessages
        }).finally(() => proposalMcp.close());
        proposalPassUsage = proposalResult.totalUsage;

        progressPayload = getSessionPayload(sessionId);
        runTasks = progressPayload.tasks.filter((task) => task.runId === runId);
        runToolCalls = progressPayload.toolCalls.filter((call) => call.runId === runId);
      }

      if (
        shouldAttemptDeterministicXmlProposal({
          userRequest: effectiveUserContent,
          allowFileEdits,
          toolCalls: runToolCalls
        })
      ) {
        await tryDeterministicRokuIconProposal(sessionId, effectiveUserContent, runToolCalls);
        progressPayload = getSessionPayload(sessionId);
        runTasks = progressPayload.tasks.filter((task) => task.runId === runId);
        runToolCalls = progressPayload.toolCalls.filter((call) => call.runId === runId);
      }

      const finalAnswerMessages = [
        {
          role: "user" as const,
          content: buildFinalAnswerInput({
            userRequest: effectiveUserContent,
            draftContent,
            tasks: runTasks,
            toolCalls: runToolCalls
          })
        }
      ];
      appendRunEvent(
        sessionId,
        runId,
        "prompt_assembled",
        buildPromptSnapshotPayload({
          phase: "final_answer_pass",
          provider,
          model,
          shouldUseWorkflow: true,
          allowFileEdits,
          systemPrompt: finalAnswerPrompt,
          messages: finalAnswerMessages,
          rawMessageCount: finalAnswerMessages.length,
          userRequest: effectiveUserContent,
          memoryDebug: {
            projectId: activeProject?.id ?? null,
            hasSessionSummary: Boolean(sessionPayload.session.summary),
            coldMemoryTriggered: coldMemory.triggered,
            coldMemoryHitCount: coldMemory.hitCount
          }
        })
      );
      const finalResult = await generateText({
        model: getModel(provider, model),
        system: finalAnswerPrompt,
        abortSignal: AbortSignal.timeout(30000),
        messages: finalAnswerMessages
      });
      assistantContent = finalResult.text.trim().length > 0 ? finalResult.text : draftContent;
      assistantContent = ensureStepsSectionReflectsWorkflowTasks(assistantContent, runTasks, runToolCalls);
      await completeOpenTasksFromFinalAnswer(sessionId, runId, assistantContent, runTasks.map((task) => task.id));
      usage = mergeUsage(mergeUsage(result.totalUsage, proposalPassUsage), finalResult.totalUsage);
      finishReason = finalResult.finishReason;
    } else {
      const plainResult = await generateText({
        model: getModel(provider, model),
        abortSignal: AbortSignal.timeout(30000),
        system: systemPromptWithMemory,
        messages: initialModelMessages
      });

      assistantContent =
        plainResult.text.trim().length > 0 ? plainResult.text.trim() : buildPlainChatFallbackAssistantMessage();
      usage = plainResult.totalUsage;
      finishReason = plainResult.finishReason;
      failureStage = "final_answer";
      updateRunStatus(sessionId, runId, "finalizing", {
        eventType: "plain_response_completed",
        eventPayload: {
          responseLength: assistantContent.length
        }
      });
    }
    failureStage = "persistence";

    let payload = persistAssistantMessage({
      sessionId,
      runId,
      provider,
      model,
      assistantContent,
      usage,
      finishReason
    });

    const compactedSession = await compactSessionIfNeeded({
      sessionId,
      provider,
      model
    });

    if (compactedSession) {
      payload = getSessionPayload(sessionId);
    }

    if (activeProject) {
      const memoryUpdate = await consolidateProjectHotMemory({
        sessionId,
        provider,
        model,
        messages: payload.messages.map((message) => ({
          role: message.role,
          content: message.content
        })),
        tasks: payload.tasks
      });

      if (memoryUpdate) {
        activeProject = memoryUpdate.project;
        hotMemory = {
          hotMemory: memoryUpdate.hotMemory,
          projectUserMemory: memoryUpdate.projectUserMemory
        };
      }
    }

    return Response.json({
      message: assistantContent,
      usage,
      provider,
      model,
      session: payload.session,
      messages: payload.messages,
      tasks: payload.tasks,
      toolCalls: payload.toolCalls,
      runEvents: payload.runEvents,
      totalUsage: payload.totalUsage,
      memoryDebug: buildMemoryDebug(activeProject, hotMemory, coldMemory)
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown model error.";
    updateRunStatus(sessionId, runId, "failed", {
      failureStage,
      errorMessage: message,
      clearActiveRun: true,
      eventType: "run_failed",
      eventPayload: {
        failureStage,
        errorMessage: message
      }
    });

    return Response.json(
      {
        error: message
      },
      { status: 500 }
    );
  }
}

function buildPromptSnapshotPayload(input: {
  phase: "initial" | "proposal_pass" | "final_answer_pass";
  provider: "openai" | "gemini";
  model: string;
  shouldUseWorkflow: boolean;
  allowFileEdits: boolean;
  systemPrompt: string;
  messages: ReturnType<typeof buildModelMessages>;
  rawMessageCount: number;
  userRequest: string;
  memoryDebug: {
    projectId: string | null;
    hasSessionSummary: boolean;
    coldMemoryTriggered: boolean;
    coldMemoryHitCount: number;
  };
}) {
  return {
    phase: input.phase,
    provider: input.provider,
    model: input.model,
    agentMode: input.shouldUseWorkflow ? "workflow" : "plain_chat",
    allowFileEdits: input.allowFileEdits,
    rawMessageCount: input.rawMessageCount,
    userRequest: input.userRequest,
    memoryDebug: input.memoryDebug,
    systemPrompt: input.systemPrompt,
    messages: input.messages.map((message) => ({
      role: message.role,
      content: serializePromptContentForDebug(message.content)
    }))
  };
}

function serializePromptContentForDebug(
  content: string | Array<{ type: "text"; text: string } | { type: "image"; image: string; mimeType: string }>
) {
  if (typeof content === "string") {
    return content;
  }

  return content.map((part) =>
    part.type === "text"
      ? {
          type: "text",
          text: part.text
        }
      : {
          type: "image",
          mimeType: part.mimeType,
          image: `[omitted data URL, ${part.image.length} chars]`
        }
  );
}

function buildModelMessages(messages: Array<{ role: "user" | "assistant"; content: string; imageAttachment?: ImageAttachment | null }>) {
  return messages.map((message) => {
    if (message.role === "assistant") {
      return {
        role: "assistant" as const,
        content: message.content
      };
    }

    if (!message.imageAttachment) {
      return {
        role: "user" as const,
        content: message.content
      };
    }

    const parts: Array<{ type: "text"; text: string } | { type: "image"; image: string; mimeType: string }> = [];

    if (message.content.trim().length > 0) {
      parts.push({
        type: "text",
        text: message.content
      });
    }

    parts.push({
      type: "image",
      image: message.imageAttachment.dataUrl,
      mimeType: message.imageAttachment.mimeType
    });

    return {
      role: "user" as const,
      content: parts
    };
  });
}

function buildSystemPrompt(input: {
  basePrompt: string;
  allowFileEdits: boolean;
  project: ProjectRecord | null;
  sessionSummary: string | null;
  hotMemory: { hotMemory: string | null; projectUserMemory: string | null } | null;
  coldMemory: ReturnType<typeof resolveColdMemory>;
}) {
  const { allowFileEdits, basePrompt, project, sessionSummary, hotMemory, coldMemory } = input;
  const projectContext = project
    ? [
        "",
        "Current project context:",
        `- Project name: ${project.name}`,
        `- Project workspace: ${project.workspacePath}`
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const hotMemoryContext =
    hotMemory && (hotMemory.hotMemory || hotMemory.projectUserMemory)
      ? [
          "",
          "Hot memory (project-scoped, stable facts only):",
          "Treat hot memory as the durable project baseline. Prefer it over stale historical context unless the current user request or current code clearly supersedes it.",
          hotMemory.hotMemory ? "hot_memory" : null,
          hotMemory.hotMemory ? hotMemory.hotMemory : null,
          hotMemory.projectUserMemory ? "project_scoped_conventions" : null,
          hotMemory.projectUserMemory ? hotMemory.projectUserMemory : null
        ]
          .filter(Boolean)
          .join("\n")
      : "";
  const sessionSummaryContext = sessionSummary
    ? [
        "",
        "Session summary (older conversation already compacted):",
        "Use this as compressed context for earlier parts of the current chat. Prefer the recent raw messages below when they conflict.",
        sessionSummary
      ].join("\n")
    : "";
  const coldMemoryContext =
    coldMemory.hits.length > 0
      ? [
          "",
          "Cold memory hits (project-scoped, retrieved on demand):",
          "Use cold memory as historical context, not as guaranteed current truth. Verify against current code, files, and the user's latest request before relying on it.",
          ...coldMemory.hits.map((hit) => formatColdMemoryHitForPrompt(hit))
        ].join("\n")
      : "";

  return [
    basePrompt,
    "",
    "Current session capability:",
    allowFileEdits
      ? "- Edit mode is enabled. You may use `replaceInFile` for small exact replacements after reading the target file, then verify with another read."
      : "- Read-only mode is enabled. You may inspect files, but you must not edit files or claim edits were made.",
    projectContext,
    sessionSummaryContext,
    hotMemoryContext,
    coldMemoryContext
  ].join("\n");
}

function formatColdMemoryHitForPrompt(hit: ReturnType<typeof resolveColdMemory>["hits"][number]) {
  const parsed = parseStructuredColdMemorySummary(hit.summary);
  const details = parsed.details.slice(0, 2);
  const parts = parsed.request ? [parsed.request, ...details] : details;
  const compact = normalizeColdMemoryPromptText(parts.join("; "), 220);

  return compact.length > 0 ? `- [${hit.sourceType}] ${hit.title}: ${compact}` : `- [${hit.sourceType}] ${hit.title}`;
}

function parseStructuredColdMemorySummary(value: string) {
  const lines = value
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  let request = "";
  const details: string[] = [];

  for (const line of lines) {
    if (/^request:/i.test(line)) {
      request = line.replace(/^request:\s*/i, "").trim();
      continue;
    }

    if (/^key details:/i.test(line)) {
      continue;
    }

    if (/^-\s+/.test(line)) {
      details.push(line.replace(/^-\s+/, "").trim());
      continue;
    }

    details.push(line);
  }

  return {
    request,
    details
  };
}

function normalizeColdMemoryPromptText(value: string, maxLength: number) {
  const normalized = value.replace(/\s+/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

function buildConversationWindow(messages: ChatMessage[], maxMessages = SESSION_RAW_MESSAGE_LIMIT) {
  const rawMessages = messages.filter((message) => !message.compacted);

  if (rawMessages.length <= maxMessages) {
    return rawMessages;
  }

  return rawMessages.slice(-maxMessages);
}

function resolveColdMemory(input: {
  project: ProjectRecord;
  userRequest: string;
  messageCount: number;
  excludeSessionId?: string | null;
}) {
  const decision = getColdMemoryDecision(input.userRequest, input.messageCount);

  if (!decision.triggered) {
    return emptyColdMemoryDebug(input.userRequest, decision.reason);
  }

  const hits = findProjectColdMemory(input.project.id, input.userRequest, {
    excludeSessionId: input.excludeSessionId,
    limit: 4
  });

  return {
    triggered: true,
    reason: decision.reason,
    query: input.userRequest,
    hitCount: hits.length,
    hits
  };
}

function getColdMemoryDecision(userRequest: string, messageCount: number) {
  const normalized = userRequest.trim().toLowerCase();

  if (
    /\b(previous|earlier|last time|before|continue|resume|again|remember|same as before|historical|later|todo|follow[\s-]?up|next steps?|remaining|left to do|pending)\b|之前|上次|以前|继续|延续|还记得|同样|之后|后面|待办|后续/i.test(
      normalized
    )
  ) {
    return {
      triggered: true,
      reason: "Matched explicit history or follow-up cue."
    };
  }

  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  const isShortRequest = normalized.length > 0 && (normalized.length <= 80 || wordCount <= 12);
  const hasAmbiguousReference =
    /\b(it|this|that|they|them|we|later|next|remaining|left|do)\b|这个|那个|这件事|那件事|后面/i.test(normalized);

  if (messageCount <= 1 && isShortRequest && hasAmbiguousReference) {
    return {
      triggered: true,
      reason: "Short ambiguous request in a fresh chat; likely needs project history."
    };
  }

  return {
    triggered: false,
    reason: "No history cue matched for this request."
  };
}

function emptyColdMemoryDebug(query: string, reason: string) {
  return {
    triggered: false,
    reason,
    query,
    hitCount: 0,
    hits: []
  };
}

function buildMemoryDebug(
  project: ProjectRecord | null,
  hotMemory: { hotMemory: string | null; projectUserMemory: string | null } | null,
  coldMemory: ReturnType<typeof resolveColdMemory>
): MemoryDebugInfo {
  return {
    projectId: project?.id ?? null,
    hotMemory: hotMemory
      ? {
          hotMemory: hotMemory.hotMemory,
          projectUserMemory: hotMemory.projectUserMemory
        }
      : null,
    coldMemory
  };
}

function ensureStepsSectionReflectsWorkflowTasks(
  content: string,
  tasks: ReturnType<typeof getSessionPayload>["tasks"],
  toolCalls: ToolCallRecord[]
) {
  const displayTasks = filterWorkflowTasksForObservedWork(tasks, toolCalls);

  if (displayTasks.length === 0) {
    return content;
  }

  const stepsSection = [
    "## Steps completed",
    "",
    ...displayTasks
      .sort((left, right) => left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt))
      .map((task) => `- ${task.title}`)
  ].join("\n");

  if (/^## Steps completed[\s\S]*?(?=^## Final result)/m.test(content)) {
    return content.replace(/^## Steps completed[\s\S]*?(?=^## Final result)/m, `${stepsSection}\n\n`);
  }

  return `${stepsSection}\n\n${content}`;
}

function filterWorkflowTasksForObservedWork(
  tasks: ReturnType<typeof getSessionPayload>["tasks"],
  toolCalls: ToolCallRecord[]
) {
  const hasSuccessfulAppliedEdit = toolCalls.some(
    (call) => call.toolName === "replaceInFile" && call.status === "success"
  );
  const hasReadyEditProposal = toolCalls.some(
    (call) => call.toolName === "proposeReplaceInFile" && call.status === "success" && isReadyProposalOutput(call)
  );
  const hasAttemptedEditProposal = toolCalls.some((call) => call.toolName === "proposeReplaceInFile");

  return tasks.filter((task) => {
    const normalizedTitle = task.title.toLowerCase();

    if (/^apply exact replacement$/.test(normalizedTitle)) {
      return hasSuccessfulAppliedEdit || hasReadyEditProposal;
    }

    if (/^verify edited file$/.test(normalizedTitle)) {
      return hasSuccessfulAppliedEdit || hasReadyEditProposal || hasAttemptedEditProposal;
    }

    return true;
  });
}

async function ensureReviewWorkflowTasks(sessionId: string, runId: string, userRequest: string) {
  if (!isReviewLikeRequest(userRequest)) {
    return;
  }

  const payload = getSessionPayload(sessionId);
  const normalizedTitles = payload.tasks
    .filter((task) => task.runId === runId)
    .map((task) => task.title.toLowerCase());
  const hasAnalyzeTask = normalizedTitles.some((title) => /analy[sz]e|observed/.test(title));
  const hasReportTask = normalizedTitles.some((title) => /report|finding|limit/.test(title));

  if (!hasAnalyzeTask) {
    await createTaskTool(sessionId, {
      title: "Analyze observed behavior",
      description: "Compare the inspected code evidence with the user's reliability or review question.",
      dependsOnTaskIds: [],
      acceptanceCriteria: ["Observed behavior is separated from inferred limits."],
      status: "in_progress"
    });
  }

  if (!hasReportTask) {
    await createTaskTool(sessionId, {
      title: "Report findings and limits",
      description: "Produce a conservative review answer with observed behavior, reliability limits, and recommended improvement.",
      dependsOnTaskIds: [],
      acceptanceCriteria: ["The final answer avoids unsupported reliability or concurrency claims."],
      status: "in_progress"
    });
  }
}

async function completeOpenTasksFromFinalAnswer(
  sessionId: string,
  runId: string,
  assistantContent: string,
  eligibleTaskIds: string[]
) {
  const payload = getSessionPayload(sessionId);
  const eligibleTaskIdSet = new Set(eligibleTaskIds);
  const openTasks = payload.tasks.filter(
    (task) => task.runId === runId && eligibleTaskIdSet.has(task.id) && task.status !== "done"
  );

  for (const task of openTasks) {
    await completeTaskTool(sessionId, {
      taskId: task.id,
      executionNotes: `Completed by final answer: ${summarizeForTaskNote(assistantContent)}`,
      verificationResult: "The final assistant response contains the user-facing deliverable for this workflow step."
    });
  }
}

function summarizeForTaskNote(content: string) {
  const normalized = content.replace(/\s+/g, " ").trim();

  if (normalized.length <= 220) {
    return normalized;
  }

  return `${normalized.slice(0, 217).trimEnd()}...`;
}

function shouldForceEditProposal(input: {
  userRequest: string;
  allowFileEdits: boolean;
  toolCalls: ToolCallRecord[];
}) {
  if (input.allowFileEdits || !isLikelyEditRequest(input.userRequest)) {
    return false;
  }

  const hasReadyProposal = input.toolCalls.some(
    (call) => call.toolName === "proposeReplaceInFile" && call.status === "success" && isReadyProposalOutput(call)
  );
  const hasAppliedEdit = input.toolCalls.some(
    (call) => call.toolName === "replaceInFile" && call.status === "success"
  );
  const hasReadFile = input.toolCalls.some((call) => call.toolName === "readFile" && call.status === "success");

  return hasReadFile && !hasReadyProposal && !hasAppliedEdit;
}

function shouldAttemptDeterministicXmlProposal(input: {
  userRequest: string;
  allowFileEdits: boolean;
  toolCalls: ToolCallRecord[];
}) {
  if (input.allowFileEdits || !isLikelyEditRequest(input.userRequest)) {
    return false;
  }

  const hasReadyProposal = input.toolCalls.some(
    (call) => call.toolName === "proposeReplaceInFile" && call.status === "success" && isReadyProposalOutput(call)
  );
  const hasSuccessfulEdit = input.toolCalls.some(
    (call) => call.toolName === "replaceInFile" && call.status === "success"
  );
  const hasNotFoundProposal = input.toolCalls.some(
    (call) =>
      call.toolName === "proposeReplaceInFile" &&
      call.status === "success" &&
      readString(parseToolJson(call.outputJson), "status") === "not_found"
  );

  return hasNotFoundProposal && !hasReadyProposal && !hasSuccessfulEdit;
}

function buildEditProposalFallbackInput(input: {
  userRequest: string;
  draftContent: string;
  toolCalls: ToolCallRecord[];
}) {
  const workspaceEvidence = buildWorkspaceEvidence(input.toolCalls);
  return [
    `User request:\n${input.userRequest}`,
    "",
    "Observed workspace evidence:",
    workspaceEvidence,
    "",
    "Draft response so far:",
    input.draftContent,
    "",
    "Prepare one approval-ready exact edit proposal now if the observed file content supports it."
  ].join("\n");
}

function isLikelyEditRequest(content: string) {
  return /\b(fix|adjust|tweak|repair|resolve|correct|change|modify|update|edit|replace|insert|add|remove|delete|rename|create|write|move|reposition|shift|resize|smaller|larger|bigger|overlap|overlapping|spacing|padding|margin|font|color|align|icon|button|text)\b/i.test(
    content
  );
}

function shouldUseWorkflowAgent(input: {
  userRequest: string;
  allowFileEdits: boolean;
  messageCount: number;
  hasImageAttachment: boolean;
}) {
  const normalized = input.userRequest.trim().toLowerCase();

  if (normalized.length === 0) {
    return false;
  }

  if (input.allowFileEdits || isLikelyEditRequest(normalized) || isReviewLikeRequest(normalized)) {
    return true;
  }

  if (
    isWorkspaceInspectionRequest(normalized) ||
    isExplicitWorkflowRequest(normalized) ||
    isSynthesisOrRecommendationRequest(normalized, input.messageCount)
  ) {
    return true;
  }

  if (isConversationalTurn(normalized, input.hasImageAttachment)) {
    return false;
  }

  if (hasExecutionIntent(normalized)) {
    return true;
  }

  return input.messageCount > 2 && normalized.length > 120;
}

function isWorkspaceInspectionRequest(content: string) {
  return /\b(code|repo|repository|workspace|file|files|function|component|route|prompt|schema|sql|database|db|api|bug|issue|test|refactor|debug|trace|log)\b/i.test(
    content
  );
}

function isExplicitWorkflowRequest(content: string) {
  return /\b(plan|steps|step by step|todo|to-do|task|tasks|workflow|checklist|milestone)\b|计划|步骤|任务|清单/i.test(
    content
  );
}

function isSynthesisOrRecommendationRequest(content: string, messageCount: number) {
  const asksForJudgment =
    /\b(recommend|recommendation|advise|advice|suggest|suggestion|best|choose|decide|which|what would you|what should|itinerary|schedule|option|options)\b|推荐|建议|选哪|怎么选|行程|安排|方案/i.test(
      content
    );
  const referencesPriorContext =
    /\b(given everything|everything we'?ve discussed|discussed so far|so far|based on this|based on that|all this|our conversation)\b|目前|到目前|前面|刚才|综合|基于这些/i.test(
      content
    );

  return asksForJudgment && (messageCount > 2 || referencesPriorContext);
}

function isConversationalTurn(content: string, hasImageAttachment: boolean) {
  if (hasImageAttachment) {
    return false;
  }

  if (/^(hi|hello|hey|thanks|thank you|ok|okay|cool|sounds good)\b/i.test(content)) {
    return true;
  }

  if (
    /^(i[' ]?m|i am|my|we[' ]?re|we are|there is|there are|it is|it'?s)\b/i.test(content) &&
    !/[?]/.test(content) &&
    !hasExecutionIntent(content)
  ) {
    return true;
  }

  const wordCount = content.split(/\s+/).filter(Boolean).length;
  return wordCount <= 14 && !hasExecutionIntent(content) && !isWorkspaceInspectionRequest(content);
}

function hasExecutionIntent(content: string) {
  return /\b(build|write|draft|create|implement|fix|solve|investigate|inspect|analy[sz]e|review|compare|summari[sz]e|explain|design|generate|prepare|update|change|find|search|look up|check)\b|帮我|请|写个|做个|看看|分析|检查|解释|总结|生成|修改|修复/i.test(
    content
  );
}

function isReadyProposalOutput(call: ToolCallRecord) {
  const output = parseToolJson(call.outputJson);
  return readString(output, "status") === "ready";
}

async function tryDeterministicRokuIconProposal(
  sessionId: string,
  userRequest: string,
  toolCalls: ToolCallRecord[]
) {
  if (!/play icon/i.test(userRequest) || !/\b(smaller|smaller size|shrink|reduce)\b/i.test(userRequest)) {
    return;
  }

  const latestXmlRead = [...toolCalls]
    .reverse()
    .find((call) => call.toolName === "readFile" && call.status === "success" && isXmlReadCall(call));

  if (!latestXmlRead) {
    return;
  }

  const output = parseToolJson(latestXmlRead.outputJson);
  const path = readString(output, "path");
  const content = readString(output, "content");

  if (!path || !content) {
    return;
  }

  const proposal = buildSmallerPlayIconProposal(content);

  if (!proposal) {
    return;
  }

  await proposeReplaceInFileTool(sessionId, {
    path,
    search: proposal.search,
    replace: proposal.replace
  });
}

function isXmlReadCall(call: ToolCallRecord) {
  const output = parseToolJson(call.outputJson);
  const path = readString(output, "path") ?? readString(parseToolJson(call.inputJson), "path");
  return typeof path === "string" && path.endsWith(".xml");
}

function buildSmallerPlayIconProposal(content: string) {
  const iconGroupPattern =
    /(\s*)<Group translation="\[(-?\d+),\s*(-?\d+)\]">\s*\n\s*<Rectangle width="(\d+)" height="(\d+)" color="0xFFFFFF" cornerRadius="(\d+)" \/>\s*\n\s*<Label text="▶" translation="\[(-?\d+),\s*(-?\d+)\]" width="(\d+)" height="(\d+)"([^>]*)\/>\s*\n\s*<\/Group>/;
  const match = content.match(iconGroupPattern);

  if (!match) {
    return null;
  }

  const indent = match[1];
  const groupX = match[2];
  const groupY = match[3];
  const rectW = Number(match[4]);
  const rectH = Number(match[5]);
  const corner = Number(match[6]);
  const labelX = Number(match[7]);
  const labelY = Number(match[8]);
  const labelW = Number(match[9]);
  const labelH = Number(match[10]);
  const labelRest = match[11];

  if ([rectW, rectH, corner, labelW, labelH, labelX, labelY].some((value) => Number.isNaN(value))) {
    return null;
  }

  const nextRectW = Math.max(rectW - 6, 24);
  const nextRectH = Math.max(rectH - 6, 24);
  const nextCorner = Math.max(corner - 3, Math.floor(nextRectW / 2));
  const nextLabelW = Math.max(labelW - 2, 12);
  const nextLabelH = Math.max(labelH - 6, 28);
  const nextLabelX = Math.max(labelX - 2, 4);
  const nextLabelY = labelY - 2;

  const search = match[0];
  const replace = [
    `${indent}<Group translation="[${groupX}, ${groupY}]">`,
    `${indent}    <Rectangle width="${nextRectW}" height="${nextRectH}" color="0xFFFFFF" cornerRadius="${nextCorner}" />`,
    `${indent}    <Label text="▶" translation="[${nextLabelX}, ${nextLabelY}]" width="${nextLabelW}" height="${nextLabelH}"${labelRest} />`,
    `${indent}</Group>`
  ].join("\n");

  if (search === replace) {
    return null;
  }

  return { search, replace };
}

function buildFinalAnswerInput(input: {
  userRequest: string;
  draftContent: string;
  tasks: ReturnType<typeof getSessionPayload>["tasks"];
  toolCalls: ToolCallRecord[];
}) {
  const tasks = input.tasks
    .map(
      (task) =>
        `- ${task.title} [${task.status}]\n  Description: ${task.description ?? "n/a"}\n  Notes: ${
          task.executionNotes ?? "n/a"
        }\n  Verification: ${task.verificationResult ?? "n/a"}`
    )
    .join("\n");

  const workspaceEvidence = buildWorkspaceEvidence(input.toolCalls);
  const reviewGuidance = buildReviewGuidance(input.userRequest, workspaceEvidence);
  const changedFiles = buildChangedFilesGuidance(input.toolCalls);

  return `User request:\n${input.userRequest}\n\nCompleted workflow tasks:\n${tasks}\n\nSteps completed guidance:\n- The final \`Steps completed\` section must reflect every completed workflow task above, including any report or findings task.\n\nWorkspace evidence from tool calls:\n${workspaceEvidence}\n\n${changedFiles}\n\n${reviewGuidance}\n\nDraft assistant response:\n${input.draftContent}\n\nNow produce the final user-facing answer.`;
}

function buildWorkspaceEvidence(toolCalls: ToolCallRecord[]) {
  const evidence = toolCalls
    .filter((call) => call.status === "success" || isRelevantWorkspaceToolError(call))
    .sort((left, right) => left.sequence - right.sequence)
    .flatMap((call) => summarizeWorkspaceToolCall(call));

  if (evidence.length === 0) {
    return "No workspace files were inspected in this turn.";
  }

  return evidence.join("\n");
}

function summarizeWorkspaceToolCall(call: ToolCallRecord) {
  if (call.status === "error") {
    const input = parseToolJson(call.inputJson);
    const path = readString(input, "path") ?? "unknown file";
    const search = readString(input, "search");
    const replace = readString(input, "replace");

    return [
      `- ${call.toolName} failed for: ${path}`,
      `  Evidence type: failed workspace tool call; no file was changed or proposed.`,
      `  Error: ${call.errorMessage ?? "Unknown tool error."}`,
      search ? `  Search: ${search.slice(0, 500)}` : "",
      replace ? `  Replace: ${replace.slice(0, 500)}` : ""
    ].filter(Boolean);
  }

  if (call.toolName === "readFile") {
    const output = parseToolJson(call.outputJson);
    const path = readString(output, "path") ?? "unknown file";
    const content = readString(output, "content") ?? "";
    const truncated = readBoolean(output, "truncated");

    return formatReadFileEvidence(path, content, truncated);
  }

  if (call.toolName === "searchFiles") {
    const input = parseToolJson(call.inputJson);
    const output = parseToolJson(call.outputJson);
    const query = readString(input, "query") ?? "unknown query";
    const matches = readArray(output, "matches")
      .slice(0, 12)
      .map((match) => {
        const path = readString(match, "path") ?? "unknown file";
        const line = readNumber(match, "line") ?? "?";
        const preview = readString(match, "preview") ?? "";

        return `  - ${path}:${line} ${preview}`;
      });

    return [`- searchFiles: "${query}"`, ...matches];
  }

  if (call.toolName === "listFiles") {
    const output = parseToolJson(call.outputJson);
    const files = readStringArray(output, "files").slice(0, 30);

    return [`- listFiles: ${files.length} file(s) returned`, ...files.map((file) => `  - ${file}`)];
  }

  if (call.toolName === "findFiles") {
    const input = parseToolJson(call.inputJson);
    const output = parseToolJson(call.outputJson);
    const query = readString(input, "query") ?? "unknown query";
    const matches = readArray(output, "matches")
      .slice(0, 12)
      .map((match) => {
        const path = readString(match, "path") ?? "unknown file";
        const score = readNumber(match, "score") ?? 0;

        return `  - ${path} (score ${score})`;
      });

    return [`- findFiles: "${query}"`, ...matches];
  }

  if (call.toolName === "replaceInFile") {
    const output = parseToolJson(call.outputJson);
    const path = readString(output, "path") ?? "unknown file";
    const occurrences = readNumber(output, "occurrences") ?? 0;
    const bytesBefore = readNumber(output, "bytesBefore");
    const bytesAfter = readNumber(output, "bytesAfter");
    const beforeSnippet = readString(output, "beforeSnippet") ?? "";
    const afterSnippet = readString(output, "afterSnippet") ?? "";
    const byteSummary =
      typeof bytesBefore === "number" && typeof bytesAfter === "number"
        ? ` (${bytesBefore} bytes -> ${bytesAfter} bytes)`
        : "";

    return [
      `- replaceInFile observed file edit: ${path}`,
      `  Evidence type: successful exact replacement tool call; occurrences replaced: ${occurrences}${byteSummary}.`,
      beforeSnippet ? `  Before snippet: ${beforeSnippet.slice(0, 700)}` : "",
      afterSnippet ? `  After snippet: ${afterSnippet.slice(0, 700)}` : ""
    ].filter(Boolean);
  }

  if (call.toolName === "proposeReplaceInFile") {
    const output = parseToolJson(call.outputJson);
    const status = readString(output, "status") ?? "unknown";
    const path = readString(output, "path") ?? "unknown file";
    const occurrences = readNumber(output, "occurrences") ?? 0;
    const beforeSnippet = readString(output, "beforeSnippet") ?? "";
    const afterSnippet = readString(output, "afterSnippet") ?? "";
    const reason = readString(output, "reason") ?? "";

    return [
      `- proposeReplaceInFile observed pending edit: ${path}`,
      `  Evidence type: exact replacement proposal attempt only; no file was written. Status: ${status}. Occurrences matched: ${occurrences}.`,
      reason ? `  Reason: ${reason}` : "",
      beforeSnippet ? `  Proposed before snippet: ${beforeSnippet.slice(0, 700)}` : "",
      afterSnippet ? `  Proposed after snippet: ${afterSnippet.slice(0, 700)}` : ""
    ].filter(Boolean);
  }

  return [];
}

function isRelevantWorkspaceToolError(call: ToolCallRecord) {
  return call.toolName === "replaceInFile" || call.toolName === "proposeReplaceInFile";
}

function buildChangedFilesGuidance(toolCalls: ToolCallRecord[]) {
  const changedFiles = toolCalls
    .filter((call) => call.status === "success" && call.toolName === "replaceInFile")
    .map((call) => {
      const output = parseToolJson(call.outputJson);
      return readString(output, "path");
    })
    .filter((path): path is string => Boolean(path));

  if (changedFiles.length === 0) {
    const failedProposalCalls = toolCalls.filter(
      (call) => call.status === "error" && call.toolName === "proposeReplaceInFile"
    );
    const proposedFiles = toolCalls
      .filter((call) => call.status === "success" && call.toolName === "proposeReplaceInFile")
      .map((call) => {
        const output = parseToolJson(call.outputJson);
        return readString(output, "status") === "ready" ? readString(output, "path") : null;
      })
      .filter((path): path is string => Boolean(path));
    const nonReadyProposalCalls = toolCalls.filter((call) => {
      if (call.status !== "success" || call.toolName !== "proposeReplaceInFile") {
        return false;
      }

      const output = parseToolJson(call.outputJson);
      return readString(output, "status") !== "ready";
    });

    if (proposedFiles.length > 0) {
      return [
        "Changed files guidance:",
        "- No file edit tool succeeded in this turn. Do not say files were changed.",
        "- Present this as a pending proposed edit awaiting user approval.",
        ...Array.from(new Set(proposedFiles)).map((path) => `  - ${path}`)
      ].join("\n");
    }

    if (nonReadyProposalCalls.length > 0) {
      return [
        "Changed files guidance:",
        "- No file edit tool succeeded in this turn. Do not say files were changed.",
        "- The edit proposal was not approval-ready. Do not ask the user to approve applying it.",
        "- Explain the proposal status and reason from workspace evidence."
      ].join("\n");
    }

    if (failedProposalCalls.length > 0) {
      return [
        "Changed files guidance:",
        "- No file edit tool succeeded in this turn. Do not say files were changed.",
        "- No edit proposal succeeded either, so do not ask the user to approve applying an edit.",
        "- Explain why the proposal failed, using the failed tool error.",
        "- Ask for a more specific target or say the agent needs a unique exact snippet before it can prepare an approval."
      ].join("\n");
    }

    return "Changed files guidance:\n- No file edit tool succeeded in this turn. Do not include a changed-files claim.";
  }

  return [
    "Changed files guidance:",
    "- Include a `Changed files` line or short list in the `Final result` section.",
    ...Array.from(new Set(changedFiles)).map((path) => `  - ${path}`),
    "- Mention that verification came from the post-edit `readFile` evidence when available."
  ].join("\n");
}

function formatReadFileEvidence(path: string, content: string, truncated: boolean) {
  const snippets = extractRelevantCodeEvidence(content);
  const truncationNote = truncated
    ? " Evidence is truncated; do not claim the whole file was fully inspected."
    : "";

  return [
    `- readFile observed from file: ${path}${truncated ? " (truncated)" : ""}`,
    `  Evidence type: observed file content with stable line numbers.${truncationNote}`,
    indentSnippet(snippets)
  ];
}

function extractRelevantCodeEvidence(content: string) {
  const lines = content.split(/\r?\n/);
  const importantPatterns = [
    /function\s+\w+/,
    /export\s+function\s+\w+/,
    /const\s+[A-Z]\w+\s*=/,
    /const\s+\w+\s*=\s*(async\s*)?\(/,
    /async\s+function\s+\w+/,
    /recordToolCall/,
    /completeActiveTasksBeforeStartingNext/,
    /runLoggedWorkflowTool/,
    /createTaskTool/,
    /completeTaskTool/,
    /return\s+runLoggedWorkflowTool/,
    /throw new Error/
  ];
  const selected = new Map<number, string>();

  lines.forEach((line, index) => {
    if (!importantPatterns.some((pattern) => pattern.test(line))) {
      return;
    }

    const start = Math.max(0, index - 4);
    const end = Math.min(lines.length - 1, index + 10);

    for (let lineIndex = start; lineIndex <= end; lineIndex += 1) {
      selected.set(lineIndex + 1, lines[lineIndex]);
    }
  });

  if (selected.size === 0) {
    return withLineNumbers(content.split(/\r?\n/).slice(0, 120), 1).join("\n");
  }

  return Array.from(selected.entries())
    .sort(([left], [right]) => left - right)
    .slice(0, 140)
    .map(([lineNumber, line]) => `${lineNumber}: ${line}`)
    .join("\n");
}

function withLineNumbers(lines: string[], startLine: number) {
  return lines.map((line, index) => `${startLine + index}: ${line}`);
}

function buildReviewGuidance(userRequest: string, workspaceEvidence: string) {
  if (!isReviewLikeRequest(userRequest)) {
    return "Answer guidance:\n- Treat workspace evidence as observed facts only. Any broader conclusion must be labeled as inference.";
  }

  const oneFileOnly = (workspaceEvidence.match(/^- readFile observed from file:/gm) ?? []).length === 1;

  return [
    "Answer guidance for this code review or reliability analysis:",
    "- In the `Final result` section, use the labels `Observed behavior`, `Reliability limits`, and `Recommended improvement` unless the user requested a different format.",
    "- Treat file snippets as observed facts. Treat any conclusion about behavior outside the snippets as inference.",
    "- Prefer conservative conclusions. If the code only improves ordering inside one helper path, say that instead of calling the whole workflow reliable.",
    "- For reliability or timing reviews, do not write a headline sentence saying the behavior is reliable unless the evidence proves that across the relevant execution boundary.",
    "- Do not use words like guaranteed, race-free, fully reliable, or concurrency-safe unless the evidence shows explicit locking, transactions, request serialization, or equivalent protection.",
    "- Avoid positive uses of reliable or reliably. Use precise language such as updates the task status, records a tool call, orders this helper path, or does not prove full reliability.",
    "- If explicit locking, transactions, request serialization, or equivalent protection are not visible, state that the inspected code does not prove full concurrency safety.",
    oneFileOnly
      ? "- Only one file was inspected. Mention that broader cross-file behavior may require checking callers, database helpers, or request handling code."
      : "- Multiple workspace artifacts may have been inspected; cite the specific files/functions that support each claim."
  ].join("\n");
}

function isReviewLikeRequest(userRequest: string) {
  return /\b(review|reliab|bug|risk|safe|race|concurr|timing|inspect|analy[sz]e|explain)\b/i.test(
    userRequest
  );
}

function indentSnippet(content: string) {
  return content
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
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

function readBoolean(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "boolean" ? candidate : false;
}

function readArray(value: unknown, key: string) {
  if (!value || typeof value !== "object") {
    return [];
  }

  const candidate = (value as Record<string, unknown>)[key];
  return Array.isArray(candidate) ? candidate : [];
}

function readStringArray(value: unknown, key: string) {
  return readArray(value, key).filter((item): item is string => typeof item === "string");
}

function mergeUsage(first: TokenUsage, second: TokenUsage): TokenUsage {
  return {
    inputTokens: (first.inputTokens ?? 0) + (second.inputTokens ?? 0),
    outputTokens: (first.outputTokens ?? 0) + (second.outputTokens ?? 0),
    totalTokens: (first.totalTokens ?? 0) + (second.totalTokens ?? 0),
    reasoningTokens: (first.reasoningTokens ?? 0) + (second.reasoningTokens ?? 0),
    cachedInputTokens: (first.cachedInputTokens ?? 0) + (second.cachedInputTokens ?? 0)
  };
}

function emptyUsage(): TokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedInputTokens: 0
  };
}

function buildFallbackAssistantMessage(sessionId: string) {
  const payload = getSessionPayload(sessionId);
  const completedTasks = payload.tasks.filter((task) => task.status === "done");

  if (completedTasks.length === 0) {
    return "Steps completed:\n- I started the workflow, but the model did not return a final response.\n\nFinal result:\nNo final deliverable was generated. Please retry the request.\n\nNotes:\nThe tool log may contain partial progress for this turn.";
  }

  const steps = completedTasks
    .map((task) => `- ${task.title}${task.executionNotes ? `: ${task.executionNotes}` : ""}`)
    .join("\n");

  return `Steps completed:\n${steps}\n\nFinal result:\nThe workflow steps were completed, but the model did not return a final written result. Review the completed task notes in the workflow panel.\n\nNotes:\nThis fallback exists so completed tool work is not hidden when a model ends after tool calls only.`;
}

function buildPlainChatFallbackAssistantMessage() {
  return "I did not get a usable response on this turn. Please retry the message.";
}
