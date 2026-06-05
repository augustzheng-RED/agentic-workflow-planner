import { createProject, deleteProject, listProjectsWithSessions, listUnassignedSessions, updateProject } from "@/lib/db";
import { isDirectoryPath } from "@/lib/api/files";
import { errorResponse, getErrorMessage, jsonResponse, parseJsonRequest } from "@/lib/api/http";
import { defaultProvider, getDefaultModelForProvider } from "@/lib/model-catalog";
import { z } from "zod";

export const runtime = "nodejs";

const createSchema = z.object({
  name: z.string().min(1),
  workspacePath: z.string().min(1),
  description: z.string().nullable().optional(),
  hotMemory: z.string().nullable().optional(),
  projectUserMemory: z.string().nullable().optional(),
  defaultProvider: z.enum(["openai", "gemini"]).optional().default(defaultProvider),
  defaultModel: z.string().min(1).optional()
});

const updateSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1).optional(),
  workspacePath: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  hotMemory: z.string().nullable().optional(),
  projectUserMemory: z.string().nullable().optional(),
  defaultProvider: z.enum(["openai", "gemini"]).nullable().optional(),
  defaultModel: z.string().nullable().optional()
});

const deleteSchema = z.object({
  projectId: z.string().min(1)
});

export async function GET() {
  return jsonResponse(buildProjectCollectionPayload());
}

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, createSchema, {
    invalidMessage: "Invalid project request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  if (!(await isDirectoryPath(parsed.data.workspacePath))) {
    return errorResponse("Workspace path must be a directory.");
  }

  try {
    const projectDefaultProvider = parsed.data.defaultProvider ?? defaultProvider;
    const project = createProject({
      ...parsed.data,
      defaultProvider: projectDefaultProvider,
      defaultModel: parsed.data.defaultModel ?? getDefaultModelForProvider(projectDefaultProvider)
    });
    return jsonResponse({
      project,
      ...buildProjectCollectionPayload()
    });
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Project creation failed."));
  }
}

export async function PATCH(request: Request) {
  const parsed = await parseJsonRequest(request, updateSchema, {
    invalidMessage: "Invalid project update."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  if (parsed.data.workspacePath && !(await isDirectoryPath(parsed.data.workspacePath))) {
    return errorResponse("Workspace path must be a directory.");
  }

  try {
    const project = updateProject(parsed.data.projectId, {
      name: parsed.data.name,
      workspacePath: parsed.data.workspacePath,
      description: parsed.data.description,
      hotMemory: parsed.data.hotMemory,
      projectUserMemory: parsed.data.projectUserMemory,
      defaultProvider: parsed.data.defaultProvider,
      defaultModel: parsed.data.defaultModel
    });
    return jsonResponse({
      project,
      ...buildProjectCollectionPayload()
    });
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Project update failed."), 404);
  }
}

export async function DELETE(request: Request) {
  const parsed = await parseJsonRequest(request, deleteSchema, {
    invalidMessage: "Invalid project delete request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  try {
    deleteProject(parsed.data.projectId);
    return jsonResponse(buildProjectCollectionPayload());
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Project delete failed."), 404);
  }
}

function buildProjectCollectionPayload() {
  return {
    projects: listProjectsWithSessions(),
    unassignedSessions: listUnassignedSessions()
  };
}
