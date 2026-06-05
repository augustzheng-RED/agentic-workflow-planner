import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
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
} from "../lib/workflow-core";

const sessionId = process.env.WORKFLOW_MCP_SESSION_ID;
const allowFileEdits = process.env.WORKFLOW_MCP_ALLOW_FILE_EDITS === "true";

if (!sessionId) {
  throw new Error("WORKFLOW_MCP_SESSION_ID is required.");
}

const server = new McpServer({
  name: "agentic-workflow-tools",
  version: "0.1.0"
});

function asTextContent(output: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(output, null, 2)
      }
    ]
  };
}

server.registerTool(
  "createTask",
  {
    description:
      "Record one concrete workflow step in the current session. Prefer 2-3 focused steps for a sufficiently specified request so the workflow is visible instead of one-shot.",
    inputSchema: createTaskInputSchema
  },
  async (input) => asTextContent(await createTaskTool(sessionId, input))
);

server.registerTool(
  "listTasks",
  {
    description: "List the current workflow tasks for this session before updating or summarizing them.",
    inputSchema: listTasksInputSchema
  },
  async (input) => asTextContent(await listTasksTool(sessionId, input))
);

server.registerTool(
  "updateTaskStatus",
  {
    description: "Update the status of an existing workflow step. Use listTasks first when the task id is unknown.",
    inputSchema: updateTaskStatusInputSchema
  },
  async (input) => asTextContent(await updateTaskStatusTool(sessionId, input))
);

server.registerTool(
  "completeTask",
  {
    description:
      "Mark the current tracked workflow step done after the assistant response has covered it. Store the concrete work product or decision.",
    inputSchema: completeTaskInputSchema
  },
  async (input) => asTextContent(await completeTaskTool(sessionId, input))
);

server.registerTool(
  "saveSummary",
  {
    description: "Save a concise session summary that can be used when the workflow is resumed later.",
    inputSchema: saveSummaryInputSchema
  },
  async (input) => asTextContent(await saveSummaryTool(sessionId, input))
);

server.registerTool(
  "listFiles",
  {
    description: "List text files inside the current workspace.",
    inputSchema: listFilesInputSchema
  },
  async (input) => asTextContent(await listFilesTool(sessionId, input))
);

server.registerTool(
  "findFiles",
  {
    description: "Locate files in the current workspace by filename or partial path.",
    inputSchema: findFilesInputSchema
  },
  async (input) => asTextContent(await findFilesTool(sessionId, input))
);

server.registerTool(
  "readFile",
  {
    description: "Read one text file from the current workspace by relative path.",
    inputSchema: readWorkspaceFileInputSchema
  },
  async (input) => asTextContent(await readWorkspaceFileTool(sessionId, input))
);

server.registerTool(
  "searchFiles",
  {
    description: "Search text files in the current workspace for a plain text query.",
    inputSchema: searchFilesInputSchema
  },
  async (input) => asTextContent(await searchFilesTool(sessionId, input))
);

server.registerTool(
  "proposeReplaceInFile",
  {
    description: "Prepare a small exact replacement in one workspace text file without writing it.",
    inputSchema: replaceInFileInputSchema
  },
  async (input) => asTextContent(await proposeReplaceInFileTool(sessionId, input))
);

if (allowFileEdits) {
  server.registerTool(
    "replaceInFile",
    {
      description: "Replace exact text in one workspace text file after reading the target file.",
      inputSchema: replaceInFileInputSchema
    },
    async (input) => asTextContent(await replaceInFileTool(sessionId, input, { allowFileEdits: true }))
  );
}

const transport = new StdioServerTransport();

server.connect(transport).catch((error) => {
  console.error(error);
  process.exit(1);
});
