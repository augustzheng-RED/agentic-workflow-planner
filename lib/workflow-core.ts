import {
  createWorkflowTask,
  getActiveRunId,
  getSessionEditMode,
  getSessionWorkspacePath,
  listWorkflowTasks,
  recordToolCall,
  saveSessionSummary,
  updateWorkflowTaskExecution,
  updateWorkflowTaskStatus
} from "@/lib/db";
import type { SessionRecord, WorkflowTask } from "@/lib/types";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { z } from "zod";

export const taskStatusSchema = z.enum(["todo", "in_progress", "done"]);

export const createTaskInputSchema = z.object({
  title: z.string().min(1).describe("Short task title."),
  description: z.string().optional().describe("Implementation details or acceptance notes."),
  dependsOnTaskIds: z
    .array(z.string().min(1))
    .optional()
    .default([])
    .describe(
      "Current-run task ids that must already exist before this task is eligible. Use ids returned by createTask or listTasks, not task titles. For a fresh plan, usually leave this empty."
    ),
  acceptanceCriteria: z
    .array(z.string().min(1))
    .optional()
    .default([])
    .describe("Observable checks that define when this task is done."),
  status: taskStatusSchema.optional().default("todo")
});

export const listTasksInputSchema = z.object({});

export const updateTaskStatusInputSchema = z.object({
  taskId: z.string().min(1).describe("The task id to update. Call listTasks first if the id is unknown."),
  status: taskStatusSchema
});

export const completeTaskInputSchema = z.object({
  taskId: z.string().min(1).describe("The task id to complete."),
  executionNotes: z.string().min(1).describe("What was produced or decided while completing this workflow step."),
  verificationResult: z.string().min(1).describe("How this conceptual step satisfies its acceptance criteria.")
});

export const saveSummaryInputSchema = z.object({
  summary: z.string().min(1).describe("A concise summary of the current workflow state.")
});

export const listFilesInputSchema = z.object({
  directory: z
    .string()
    .optional()
    .default(".")
    .describe("Workspace-relative directory to list recursively."),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .default(80)
    .describe("Maximum number of file paths to return.")
});

export const readWorkspaceFileInputSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative file path to read."),
  maxCharacters: z
    .number()
    .int()
    .min(500)
    .max(30000)
    .optional()
    .default(12000)
    .describe("Maximum number of characters to return.")
});

export const searchFilesInputSchema = z.object({
  query: z.string().min(1).describe("Plain text query to search for in workspace text files."),
  directory: z
    .string()
    .optional()
    .default(".")
    .describe("Workspace-relative directory to search recursively."),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(40)
    .describe("Maximum number of matching lines to return.")
});

export const findFilesInputSchema = z.object({
  query: z.string().min(1).describe("Filename or partial workspace-relative path to locate."),
  directory: z
    .string()
    .optional()
    .default(".")
    .describe("Workspace-relative directory to search recursively."),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(20)
    .describe("Maximum number of candidate paths to return.")
});

export const replaceInFileInputSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative text file path to modify."),
  search: z
    .string()
    .min(1)
    .describe("Exact text to replace. It must appear exactly once in the file."),
  replace: z.string().describe("Replacement text to write in place of the exact search text.")
});

export type CreateTaskInput = z.infer<typeof createTaskInputSchema>;
export type ListTasksInput = z.infer<typeof listTasksInputSchema>;
export type UpdateTaskStatusInput = z.infer<typeof updateTaskStatusInputSchema>;
export type CompleteTaskInput = z.infer<typeof completeTaskInputSchema>;
export type SaveSummaryInput = z.infer<typeof saveSummaryInputSchema>;
export type ListFilesInput = z.infer<typeof listFilesInputSchema>;
export type ReadWorkspaceFileInput = z.infer<typeof readWorkspaceFileInputSchema>;
export type SearchFilesInput = z.infer<typeof searchFilesInputSchema>;
export type FindFilesInput = z.infer<typeof findFilesInputSchema>;
export type ReplaceInFileInput = z.infer<typeof replaceInFileInputSchema>;

export type WorkflowToolName =
  | "createTask"
  | "listTasks"
  | "updateTaskStatus"
  | "completeTask"
  | "saveSummary"
  | "listFiles"
  | "findFiles"
  | "readFile"
  | "searchFiles"
  | "proposeReplaceInFile"
  | "replaceInFile";

const defaultWorkspaceRoot = process.cwd();
const ignoredDirectories = new Set([
  ".git",
  ".next",
  "node_modules",
  "data",
  ".vercel",
  "dist",
  "build",
  "coverage"
]);
const readableTextExtensions = new Set([
  "",
  ".css",
  ".brs",
  ".html",
  ".js",
  ".json",
  ".jsx",
  ".md",
  ".mjs",
  ".svg",
  ".ts",
  ".tsx",
  ".txt",
  ".xml",
  ".yml",
  ".yaml"
]);

async function runLoggedWorkflowTool<TInput, TOutput>(
  sessionId: string,
  toolName: WorkflowToolName,
  input: TInput,
  execute: () => TOutput | Promise<TOutput>
) {
  try {
    const output = await execute();

    recordToolCall({
      sessionId,
      toolName,
      input,
      output,
      status: "success"
    });

    return output;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed.";

    recordToolCall({
      sessionId,
      toolName,
      input,
      status: "error",
      errorMessage: message
    });

    throw error;
  }
}

function completeActiveTasksBeforeStartingNext(sessionId: string) {
  const runId = getActiveRunId(sessionId);
  const activeTasks = listWorkflowTasks(sessionId, { runId }).filter((task) => task.status === "in_progress");

  for (const task of activeTasks) {
    const input: CompleteTaskInput = {
      taskId: task.id,
      executionNotes: `Completed before starting the next step: ${task.title}`,
      verificationResult: "The workflow advanced to the next recorded step."
    };
    const output = updateWorkflowTaskExecution(sessionId, task.id, {
      status: "done",
      executionNotes: input.executionNotes,
      verificationResult: input.verificationResult,
      blockedReason: null
    });

    recordToolCall({
      sessionId,
      toolName: "completeTask",
      input,
      output,
      status: "success"
    });
  }
}

export function createTaskTool(sessionId: string, input: CreateTaskInput): Promise<WorkflowTask> {
  return runLoggedWorkflowTool(sessionId, "createTask", input, () => {
    completeActiveTasksBeforeStartingNext(sessionId);

    return createWorkflowTask(sessionId, input.title, input.description ?? null, "in_progress", {
      dependsOnTaskIds: input.dependsOnTaskIds,
      acceptanceCriteria: input.acceptanceCriteria
    });
  });
}

export function listTasksTool(
  sessionId: string,
  input: ListTasksInput
): Promise<{ tasks: WorkflowTask[] }> {
  return runLoggedWorkflowTool(sessionId, "listTasks", input, () => ({
    tasks: listWorkflowTasks(sessionId, { runId: getActiveRunId(sessionId) })
  }));
}

export function updateTaskStatusTool(
  sessionId: string,
  input: UpdateTaskStatusInput
): Promise<WorkflowTask> {
  return runLoggedWorkflowTool(sessionId, "updateTaskStatus", input, () =>
    updateWorkflowTaskStatus(sessionId, input.taskId, input.status)
  );
}

export function completeTaskTool(sessionId: string, input: CompleteTaskInput): Promise<WorkflowTask> {
  return runLoggedWorkflowTool(sessionId, "completeTask", input, () => {
    const task = listWorkflowTasks(sessionId, { runId: getActiveRunId(sessionId) }).find(
      (candidate) => candidate.id === input.taskId
    );

    if (!task) {
      throw new Error(`Task ${input.taskId} was not found.`);
    }

    if (task.status === "done") {
      return task;
    }

    const sanitizedInput = sanitizeCompletionInput(input);

    return updateWorkflowTaskExecution(sessionId, input.taskId, {
      status: "done",
      executionNotes: sanitizedInput.executionNotes,
      verificationResult: sanitizedInput.verificationResult,
      blockedReason: null
    });
  });
}

function sanitizeCompletionInput(input: CompleteTaskInput): CompleteTaskInput {
  return {
    ...input,
    executionNotes: sanitizeCompletionText(input.executionNotes),
    verificationResult: sanitizeCompletionText(input.verificationResult)
  };
}

function sanitizeCompletionText(value: string) {
  if (!/\breliable|reliably|guarantee|guaranteed|race-free|concurrency-safe\b/i.test(value)) {
    return value;
  }

  return "The relevant code path was inspected and the observed behavior, limits, and next checks were identified.";
}

export function saveSummaryTool(
  sessionId: string,
  input: SaveSummaryInput
): Promise<SessionRecord> {
  return runLoggedWorkflowTool(sessionId, "saveSummary", input, () =>
    saveSessionSummary(sessionId, input.summary)
  );
}

export function listFilesTool(
  sessionId: string,
  input: ListFilesInput
): Promise<{ files: string[]; truncated: boolean }> {
  return runLoggedWorkflowTool(sessionId, "listFiles", input, async () => {
    const workspaceRoot = getWorkspaceRoot(sessionId);
    const directory = resolveWorkspacePath(workspaceRoot, input.directory);
    const files = await collectWorkspaceFiles(workspaceRoot, directory, input.maxResults + 1);

    return {
      files: files.slice(0, input.maxResults).map((file) => toWorkspaceRelativePath(workspaceRoot, file)),
      truncated: files.length > input.maxResults
    };
  });
}

export function findFilesTool(
  sessionId: string,
  input: FindFilesInput
): Promise<{
  matches: Array<{ path: string; basename: string; directory: string; score: number }>;
  truncated: boolean;
}> {
  return runLoggedWorkflowTool(sessionId, "findFiles", input, async () => {
    const workspaceRoot = getWorkspaceRoot(sessionId);
    const directory = resolveWorkspacePath(workspaceRoot, input.directory);
    const files = await collectWorkspaceFiles(workspaceRoot, directory, 1000);
    const query = normalizePathForSearch(input.query);
    const queryBasename = query.split("/").at(-1) ?? query;

    const matches = files
      .map((file) => {
        const path = toWorkspaceRelativePath(workspaceRoot, file);
        const normalizedPath = normalizePathForSearch(path);
        const basename = normalizedPath.split("/").at(-1) ?? normalizedPath;
        const score = scoreFileMatch(normalizedPath, basename, query, queryBasename);

        if (score === 0) {
          return null;
        }

        return {
          path,
          basename: path.split("/").at(-1) ?? path,
          directory: path.includes("/") ? path.split("/").slice(0, -1).join("/") : ".",
          score
        };
      })
      .filter(
        (match): match is { path: string; basename: string; directory: string; score: number } =>
          match !== null
      )
      .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));

    return {
      matches: matches.slice(0, input.maxResults),
      truncated: matches.length > input.maxResults
    };
  });
}

export function readWorkspaceFileTool(
  sessionId: string,
  input: ReadWorkspaceFileInput
): Promise<{ path: string; content: string; truncated: boolean }> {
  return runLoggedWorkflowTool(sessionId, "readFile", input, async () => {
    const workspaceRoot = getWorkspaceRoot(sessionId);
    const filePath = resolveWorkspacePath(workspaceRoot, input.path);
    const fileStat = await stat(filePath);

    if (!fileStat.isFile()) {
      throw new Error(`${input.path} is not a file.`);
    }

    assertReadableTextFile(workspaceRoot, filePath);

    const content = await readFile(filePath, "utf8");

    return {
      path: toWorkspaceRelativePath(workspaceRoot, filePath),
      content: content.slice(0, input.maxCharacters),
      truncated: content.length > input.maxCharacters
    };
  });
}

export function searchFilesTool(
  sessionId: string,
  input: SearchFilesInput
): Promise<{
  matches: Array<{ path: string; line: number; preview: string }>;
  truncated: boolean;
}> {
  return runLoggedWorkflowTool(sessionId, "searchFiles", input, async () => {
    const workspaceRoot = getWorkspaceRoot(sessionId);
    const directory = resolveWorkspacePath(workspaceRoot, input.directory);
    const files = await collectWorkspaceFiles(workspaceRoot, directory, 500);
    const matches: Array<{ path: string; line: number; preview: string }> = [];
    const normalizedQuery = input.query.toLowerCase();

    for (const file of files) {
      assertReadableTextFile(workspaceRoot, file);
      const content = await readFile(file, "utf8").catch(() => "");
      const lines = content.split(/\r?\n/);

      for (const [index, line] of lines.entries()) {
        if (!line.toLowerCase().includes(normalizedQuery)) {
          continue;
        }

        matches.push({
          path: toWorkspaceRelativePath(workspaceRoot, file),
          line: index + 1,
          preview: line.trim().slice(0, 240)
        });

        if (matches.length > input.maxResults) {
          return {
            matches: matches.slice(0, input.maxResults),
            truncated: true
          };
        }
      }
    }

    return {
      matches,
      truncated: false
    };
  });
}

export function replaceInFileTool(
  sessionId: string,
  input: ReplaceInFileInput,
  options?: { allowFileEdits?: boolean }
): Promise<{
  path: string;
  occurrences: number;
  bytesBefore: number;
  bytesAfter: number;
  beforeSnippet: string;
  afterSnippet: string;
}> {
  return runLoggedWorkflowTool(sessionId, "replaceInFile", input, async () => {
    if (!options?.allowFileEdits && getSessionEditMode(sessionId) !== "edit_enabled") {
      throw new Error("File editing is disabled for this session. Enable Edit mode before using replaceInFile.");
    }

    if (input.search === input.replace) {
      throw new Error("Search and replacement text are identical; no file change was made.");
    }

    const workspaceRoot = getWorkspaceRoot(sessionId);
    const filePath = resolveWorkspacePath(workspaceRoot, input.path);
    const fileStat = await stat(filePath);

    if (!fileStat.isFile()) {
      throw new Error(`${input.path} is not a file.`);
    }

    assertReadableTextFile(workspaceRoot, filePath);

    const content = await readFile(filePath, "utf8");
    const occurrences = countExactOccurrences(content, input.search);

    if (occurrences === 0) {
      throw new Error(`Search text was not found in ${input.path}. Read the file again before editing.`);
    }

    if (occurrences > 1) {
      throw new Error(
        `Search text matched ${occurrences} times in ${input.path}. Provide a more specific snippet before editing.`
      );
    }

    const nextContent = content.replace(input.search, input.replace);
    await writeFile(filePath, nextContent, "utf8");

    return {
      path: toWorkspaceRelativePath(workspaceRoot, filePath),
      occurrences,
      bytesBefore: Buffer.byteLength(content, "utf8"),
      bytesAfter: Buffer.byteLength(nextContent, "utf8"),
      beforeSnippet: clipAround(content, input.search),
      afterSnippet: clipAround(nextContent, input.replace)
    };
  });
}

export function proposeReplaceInFileTool(
  sessionId: string,
  input: ReplaceInFileInput
): Promise<{
  status: "ready" | "no_change" | "not_found" | "ambiguous";
  path: string;
  occurrences: number;
  bytesBefore?: number;
  bytesAfter?: number;
  beforeSnippet?: string;
  afterSnippet?: string;
  reason?: string;
}> {
  return runLoggedWorkflowTool(sessionId, "proposeReplaceInFile", input, async () => {
    const workspaceRoot = getWorkspaceRoot(sessionId);
    const filePath = resolveWorkspacePath(workspaceRoot, input.path);
    const fileStat = await stat(filePath);

    if (!fileStat.isFile()) {
      throw new Error(`${input.path} is not a file.`);
    }

    assertReadableTextFile(workspaceRoot, filePath);

    const content = await readFile(filePath, "utf8");
    const occurrences = countExactOccurrences(content, input.search);
    const path = toWorkspaceRelativePath(workspaceRoot, filePath);

    if (input.search === input.replace) {
      return {
        status: "no_change" as const,
        path,
        occurrences,
        reason: "Search and replacement text are identical; no file change is needed.",
        beforeSnippet: occurrences > 0 ? clipAround(content, input.search) : undefined
      };
    }

    if (occurrences === 0) {
      return {
        status: "not_found" as const,
        path,
        occurrences,
        reason: `Search text was not found in ${input.path}.`
      };
    }

    if (occurrences > 1) {
      return {
        status: "ambiguous" as const,
        path,
        occurrences,
        reason: `Search text matched ${occurrences} times in ${input.path}. A more specific snippet is required.`,
        beforeSnippet: clipAround(content, input.search)
      };
    }

    const nextContent = content.replace(input.search, input.replace);

    return {
      status: "ready" as const,
      path,
      occurrences,
      bytesBefore: Buffer.byteLength(content, "utf8"),
      bytesAfter: Buffer.byteLength(nextContent, "utf8"),
      beforeSnippet: clipAround(content, input.search),
      afterSnippet: clipAround(nextContent, input.replace)
    };
  });
}

function getWorkspaceRoot(sessionId: string) {
  return getSessionWorkspacePath(sessionId) || defaultWorkspaceRoot;
}

function resolveWorkspacePath(workspaceRoot: string, path: string) {
  const resolvedPath = resolve(workspaceRoot, path);
  const relativePath = relative(workspaceRoot, resolvedPath);

  if (relativePath.startsWith("..") || relativePath === ".." || relativePath.startsWith(`..${sep}`)) {
    throw new Error(`Path ${path} is outside the workspace.`);
  }

  return resolvedPath;
}

async function collectWorkspaceFiles(workspaceRoot: string, root: string, limit: number): Promise<string[]> {
  const rootStat = await stat(root);

  if (rootStat.isFile()) {
    assertReadableTextFile(workspaceRoot, root);
    return [root];
  }

  if (!rootStat.isDirectory()) {
    throw new Error(`${toWorkspaceRelativePath(workspaceRoot, root)} is not a directory.`);
  }

  const files: string[] = [];
  const entries = await readdir(root, { withFileTypes: true });

  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (files.length >= limit) {
      break;
    }

    if (entry.name.startsWith(".DS_Store")) {
      continue;
    }

    const fullPath = resolve(root, entry.name);

    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) {
        continue;
      }

      files.push(...(await collectWorkspaceFiles(workspaceRoot, fullPath, limit - files.length)));
      continue;
    }

    if (entry.isFile() && isReadableTextFile(fullPath)) {
      files.push(fullPath);
    }
  }

  return files;
}

function assertReadableTextFile(workspaceRoot: string, path: string) {
  if (!isReadableTextFile(path)) {
    throw new Error(`${toWorkspaceRelativePath(workspaceRoot, path)} is not a supported text file.`);
  }
}

function isReadableTextFile(path: string) {
  return readableTextExtensions.has(extname(path).toLowerCase());
}

function toWorkspaceRelativePath(workspaceRoot: string, path: string) {
  const relativePath = relative(workspaceRoot, path);
  return relativePath.length > 0 ? relativePath : ".";
}

function normalizePathForSearch(value: string) {
  return value.replaceAll("\\", "/").toLowerCase();
}

function scoreFileMatch(
  normalizedPath: string,
  basename: string,
  query: string,
  queryBasename: string
) {
  if (normalizedPath === query) {
    return 100;
  }

  if (basename === queryBasename) {
    return 90;
  }

  if (normalizedPath.endsWith(`/${query}`)) {
    return 80;
  }

  if (normalizedPath.includes(query)) {
    return 60;
  }

  if (basename.includes(queryBasename)) {
    return 50;
  }

  return 0;
}

function countExactOccurrences(content: string, search: string) {
  let count = 0;
  let offset = 0;

  while (offset <= content.length) {
    const matchIndex = content.indexOf(search, offset);

    if (matchIndex === -1) {
      return count;
    }

    count += 1;
    offset = matchIndex + search.length;
  }

  return count;
}

function clipAround(content: string, needle: string) {
  const matchIndex = content.indexOf(needle);

  if (matchIndex === -1) {
    return "";
  }

  const start = Math.max(0, matchIndex - 220);
  const end = Math.min(content.length, matchIndex + needle.length + 220);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < content.length ? "..." : "";

  return `${prefix}${content.slice(start, end)}${suffix}`;
}
