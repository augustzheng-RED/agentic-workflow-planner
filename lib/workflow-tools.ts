import {
  completeTaskInputSchema,
  completeTaskTool,
  createTaskInputSchema,
  createTaskTool,
  findFilesInputSchema,
  findFilesTool,
  listFilesInputSchema,
  listFilesTool,
  listTasksInputSchema,
  listTasksTool,
  proposeReplaceInFileTool,
  readWorkspaceFileInputSchema,
  readWorkspaceFileTool,
  replaceInFileInputSchema,
  replaceInFileTool,
  saveSummaryInputSchema,
  saveSummaryTool,
  searchFilesInputSchema,
  searchFilesTool,
  updateTaskStatusInputSchema,
  updateTaskStatusTool
} from "@/lib/workflow-core";
import { tool } from "ai";

export function buildWorkflowTools(sessionId: string, options?: { allowFileEdits?: boolean }) {
  const tools = {
    createTask: tool({
      description:
        "Record one concrete workflow step in the current session. Prefer 2-3 focused steps for a sufficiently specified request so the workflow is visible instead of one-shot. The active step may be created with status in_progress. Starting a new task automatically completes any existing in_progress task, so do not call completeTask for the previous task after you create the next one. `dependsOnTaskIds` must use ids from the current run, not task titles; on a fresh plan, leave dependencies empty until the prerequisite task has been created.",
      inputSchema: createTaskInputSchema,
      execute: async (input) => createTaskTool(sessionId, input)
    }),

    listTasks: tool({
      description: "List the current workflow tasks for this session before updating or summarizing them.",
      inputSchema: listTasksInputSchema,
      execute: async (input) => listTasksTool(sessionId, input)
    }),

    updateTaskStatus: tool({
      description:
        "Update the status of an existing workflow step. Use this when moving an existing step to in_progress or changing explicit status. Use listTasks first when you need to find the task id.",
      inputSchema: updateTaskStatusInputSchema,
      execute: async (input) => updateTaskStatusTool(sessionId, input)
    }),

    completeTask: tool({
      description:
        "Mark the current tracked workflow step done after the assistant response has covered it. Store the concrete work product or decision, key assumptions, and why it satisfies the step. Do not use broad verification claims such as 'reliable', 'guaranteed', or 'concurrency-safe' unless the inspected evidence proves that. Do not call this for a previous task that was already completed automatically when a newer task was created.",
      inputSchema: completeTaskInputSchema,
      execute: async (input) => completeTaskTool(sessionId, input)
    }),

    saveSummary: tool({
      description: "Save a concise session summary that can be used when the workflow is resumed later.",
      inputSchema: saveSummaryInputSchema,
      execute: async (input) => saveSummaryTool(sessionId, input)
    }),

    listFiles: tool({
      description:
        "List text files inside the current workspace. Use this before reading files when the user asks about the codebase, project structure, or an unknown file path.",
      inputSchema: listFilesInputSchema,
      execute: async (input) => listFilesTool(sessionId, input)
    }),

    findFiles: tool({
      description:
        "Locate files in the current workspace by filename or partial path. Use this before readFile when the user names a file without a full confirmed path, and use it as fallback after readFile fails.",
      inputSchema: findFilesInputSchema,
      execute: async (input) => findFilesTool(sessionId, input)
    }),

    readFile: tool({
      description:
        "Read one text file from the current workspace by relative path. Use this to ground explanations, reviews, and implementation planning in the actual project files.",
      inputSchema: readWorkspaceFileInputSchema,
      execute: async (input) => readWorkspaceFileTool(sessionId, input)
    }),

    searchFiles: tool({
      description:
        "Search text files in the current workspace for a plain text query. Use this to find functions, routes, prompts, components, or related code before answering.",
      inputSchema: searchFilesInputSchema,
      execute: async (input) => searchFilesTool(sessionId, input)
    }),

    proposeReplaceInFile: tool({
      description:
        "Prepare a small exact replacement in one workspace text file without writing it. Use this in read-only mode when the user asks for a file change. Read the file first. The search text must be an exact snippet that appears once; include surrounding lines or the full XML element when a single attribute may repeat. If the result status is no_change, not_found, or ambiguous, stop retrying and report that status.",
      inputSchema: replaceInFileInputSchema,
      execute: async (input) => proposeReplaceInFileTool(sessionId, input)
    })
  };

  if (!options?.allowFileEdits) {
    return tools;
  }

  return {
    ...tools,
    replaceInFile: tool({
      description:
        "Replace exact text in one workspace text file. Use only after reading the target file. The search text must match exactly once, so this is for small, reviewable edits only.",
      inputSchema: replaceInFileInputSchema,
      execute: async (input) => replaceInFileTool(sessionId, input, { allowFileEdits: true })
    })
  };
}
