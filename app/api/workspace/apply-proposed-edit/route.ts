import {
  getSessionPayload,
  persistAssistantMessage,
  startRun,
  updateRunStatus,
  updateSessionEditMode
} from "@/lib/db";
import { errorResponse, getErrorMessage, jsonResponse, parseJsonRequest, parseJsonString } from "@/lib/api/http";
import {
  readWorkspaceFileTool,
  replaceInFileInputSchema,
  replaceInFileTool
} from "@/lib/workflow-core";
import { consolidateProjectHotMemory } from "@/lib/project-memory-consolidation";
import { compactSessionIfNeeded } from "@/lib/session-compaction";
import { z } from "zod";

export const runtime = "nodejs";

const requestSchema = z.object({
  sessionId: z.string().min(1),
  proposalToolCallId: z.string().min(1),
  rememberEditMode: z.boolean().optional().default(false)
});

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, requestSchema, {
    invalidMessage: "Invalid apply edit request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  let runContext: { sessionId: string; runId: string } | null = null;

  try {
    const { sessionId, proposalToolCallId, rememberEditMode } = parsed.data;
    let payload = getSessionPayload(sessionId);
    const proposal = payload.toolCalls.find((call) => call.id === proposalToolCallId);

    if (!proposal || proposal.toolName !== "proposeReplaceInFile" || proposal.status !== "success") {
      return errorResponse("The selected edit proposal was not found.", 404);
    }

    const proposalInput = replaceInFileInputSchema.parse(parseJsonString(proposal.inputJson, {}));
    const proposalOutput = parseJsonString<{ status?: string }>(proposal.outputJson, {});

    if (proposalOutput.status !== "ready") {
      return errorResponse("The selected edit proposal is not ready to apply.");
    }

    if (rememberEditMode) {
      payload = updateSessionEditMode(sessionId, "edit_enabled");
    }

    const triggerUserContent = rememberEditMode
      ? "Yes, apply the proposed workspace edit and do not ask next time."
      : "Yes, apply the proposed workspace edit.";
    const startedRun = startRun({
      sessionId,
      provider: payload.session.selectedProvider,
      model: payload.session.selectedModel,
      triggerUserContent,
      originalUserContent: triggerUserContent,
      parentRunId: null
    });
    const runId = startedRun.run.id;
    runContext = { sessionId, runId };
    updateRunStatus(sessionId, runId, "executing", {
      eventType: "approved_edit_started"
    });

    const editResult = await replaceInFileTool(sessionId, proposalInput, { allowFileEdits: true });
    const verification = await readWorkspaceFileTool(sessionId, {
      path: editResult.path,
      maxCharacters: 12000
    });
    const assistantContent = buildAppliedEditMessage(editResult, verification.content);

    updateRunStatus(sessionId, runId, "finalizing", {
      eventType: "approved_edit_verified",
      eventPayload: {
        path: editResult.path
      }
    });

    payload = persistAssistantMessage({
      sessionId,
      runId,
      provider: payload.session.selectedProvider,
      model: payload.session.selectedModel,
      assistantContent,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        reasoningTokens: 0,
        cachedInputTokens: 0
      },
      finishReason: "applied-proposed-edit"
    });

    const compactedSession = await compactSessionIfNeeded({
      sessionId,
      provider: payload.session.selectedProvider,
      model: payload.session.selectedModel
    });

    if (compactedSession) {
      payload = getSessionPayload(sessionId);
    }

    await consolidateProjectHotMemory({
      sessionId,
      provider: payload.session.selectedProvider,
      model: payload.session.selectedModel,
      messages: payload.messages.map((message) => ({
        role: message.role,
        content: message.content
      })),
      tasks: payload.tasks
    });

    return jsonResponse(payload);
  } catch (error) {
    const message = getErrorMessage(error, "Failed to apply proposed edit.");

    if (runContext) {
      updateRunStatus(runContext.sessionId, runContext.runId, "failed", {
        failureStage: "persistence",
        errorMessage: message,
        clearActiveRun: true,
        eventType: "approved_edit_failed",
        eventPayload: {
          errorMessage: message
        }
      });
    }

    return errorResponse(message, 500);
  }
}

function buildAppliedEditMessage(
  editResult: {
    path: string;
    bytesBefore: number;
    bytesAfter: number;
    beforeSnippet: string;
    afterSnippet: string;
  },
  verifiedContent: string
) {
  const verifiedSnippet = clip(verifiedContent, 1200);

  return [
    "## Steps completed",
    "",
    "- Applied approved workspace edit",
    "- Verified edited file",
    "",
    "## Final result",
    "",
    `Edited 1 file (${editResult.bytesBefore} bytes -> ${editResult.bytesAfter} bytes)`,
    "",
    `**Changed files:**`,
    `- \`${editResult.path}\` (+1 -1)`,
    "",
    "**Before:**",
    "```xml",
    editResult.beforeSnippet,
    "```",
    "",
    "**After:**",
    "```xml",
    editResult.afterSnippet,
    "```",
    "",
    "## Notes",
    "",
    "Verified with a post-edit file read. Current file snippet:",
    "```xml",
    verifiedSnippet,
    "```"
  ].join("\n");
}

function clip(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength)}...`;
}
