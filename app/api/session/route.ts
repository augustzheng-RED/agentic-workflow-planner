import {
  deleteSession,
  getOrCreateSession,
  listRecentSessions,
  updateSessionProject,
  updateSessionEditMode,
  updateSessionSettings,
  updateSessionWorkspace
} from "@/lib/db";
import { isDirectoryPath } from "@/lib/api/files";
import { errorResponse, getErrorMessage, jsonResponse, parseJsonRequest } from "@/lib/api/http";
import { defaultModel, defaultProvider, getDefaultModelForProvider } from "@/lib/model-catalog";
import type { Provider } from "@/lib/types";
import { z } from "zod";

export const runtime = "nodejs";

const createSchema = z.object({
  sessionId: z.string().min(1).optional(),
  projectId: z.string().min(1).nullable().optional(),
  provider: z.enum(["openai", "gemini"]).default(defaultProvider),
  model: z.string().min(1).optional()
});

const updateSchema = z.object({
  sessionId: z.string().min(1),
  provider: z.enum(["openai", "gemini"]).optional(),
  model: z.string().min(1).optional(),
  projectId: z.string().nullable().optional(),
  workspacePath: z.string().min(1).optional(),
  editMode: z.enum(["read_only", "edit_enabled"]).optional()
});

const deleteSchema = z.object({
  sessionId: z.string().min(1)
});

function buildSessionId() {
  return crypto.randomUUID();
}

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, createSchema, {
    invalidMessage: "Invalid session request.",
    transform: normalizeCreateSessionBody
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  const sessionId = parsed.data.sessionId ?? buildSessionId();
  const provider = parsed.data.provider ?? defaultProvider;
  const model = parsed.data.model ?? getDefaultModelForProvider(provider);
  const payload = getOrCreateSession(
    sessionId,
    provider,
    model,
    {
    projectId: parsed.data.projectId ?? null
    }
  );

  return jsonResponse(payload);
}

export async function PATCH(request: Request) {
  const parsed = await parseJsonRequest(request, updateSchema, {
    invalidMessage: "Invalid session update."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  try {
    let payload =
      parsed.data.provider && parsed.data.model
        ? updateSessionSettings(
            parsed.data.sessionId,
            parsed.data.provider as Provider,
            parsed.data.model
          )
        : getOrCreateSession(parsed.data.sessionId, defaultProvider, defaultModel);

    if (parsed.data.workspacePath) {
      if (!(await isDirectoryPath(parsed.data.workspacePath))) {
        return errorResponse("Workspace path must be a directory.");
      }

      payload = updateSessionWorkspace(parsed.data.sessionId, parsed.data.workspacePath);
    }

    if (Object.prototype.hasOwnProperty.call(parsed.data, "projectId")) {
      payload = updateSessionProject(parsed.data.sessionId, parsed.data.projectId ?? null);
    }

    if (parsed.data.editMode) {
      payload = updateSessionEditMode(parsed.data.sessionId, parsed.data.editMode);
    }

    return jsonResponse(payload);
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Session update failed."), 404);
  }
}

export async function GET() {
  return jsonResponse({
    sessions: listRecentSessions()
  });
}

export async function DELETE(request: Request) {
  const parsed = await parseJsonRequest(request, deleteSchema, {
    invalidMessage: "Invalid session delete request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  try {
    return jsonResponse(deleteSession(parsed.data.sessionId));
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Session delete failed."), 404);
  }
}

function normalizeCreateSessionBody(body: unknown) {
  if (!body || typeof body !== "object") {
    return {};
  }

  const candidate = body as { sessionId?: unknown; projectId?: unknown };

  return {
    ...body,
    sessionId:
      typeof candidate.sessionId === "string" && candidate.sessionId.length > 0
        ? candidate.sessionId
        : undefined,
    projectId:
      typeof candidate.projectId === "string"
        ? candidate.projectId.trim() || undefined
        : candidate.projectId === null
          ? null
          : undefined
  };
}
