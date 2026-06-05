"use client";

import { useState } from "react";

type McpStepKey = "define" | "plan" | "inspect" | "edit" | "audit";

const mcpSteps: Array<{
  key: McpStepKey;
  label: string;
  lane: string;
  summary: string;
  trigger: string;
  conversation: Array<{
    speaker: "User" | "Assistant";
    text: string;
  }>;
  systemSteps: string[];
  result: string;
  file: string;
  code: string;
}> = [
  {
    key: "define",
    label: "Define MCP tools",
    lane: "tool API",
    summary: "Each tool is a name, description, Zod input schema, and handler.",
    trigger: "At MCP server startup, workflow tools are registered from `workflow-core`.",
    conversation: [
      {
        speaker: "User",
        text: "How do we expose workflow state to the model?"
      },
      {
        speaker: "Assistant",
        text: "We define MCP tools like `createTask` and `listTasks`, each with a schema and a handler."
      }
    ],
    systemSteps: [
      "`workflow-core` defines typed Zod schemas for tool inputs.",
      "`workflow-server` registers each tool with a model-facing description.",
      "The handler receives validated input and calls the core tool function with `sessionId`.",
      "The handler returns JSON text content back through MCP."
    ],
    result:
      "The model sees a tool catalog with clear contracts: what the tool does, what input it accepts, and what result comes back.",
    file: "lib/workflow-core.ts + mcp/workflow-server.ts",
    code: [
      "export const createTaskInputSchema = z.object({",
      "  title: z.string().min(1).describe(\"Short task title.\"),",
      "  description: z.string().optional(),",
      "  acceptanceCriteria: z.array(z.string().min(1)).optional().default([]),",
      "  status: taskStatusSchema.optional().default(\"todo\")",
      "});",
      "",
      "export const listTasksInputSchema = z.object({});",
      "",
      "server.registerTool(",
      "  \"createTask\",",
      "  {",
      "    description: \"Record one concrete workflow step in the current session.\",",
      "    inputSchema: createTaskInputSchema",
      "  },",
      "  async (input) => asTextContent(await createTaskTool(sessionId, input))",
      ");",
      "",
      "server.registerTool(",
      "  \"listTasks\",",
      "  { description: \"List the current workflow tasks for this session.\", inputSchema: listTasksInputSchema },",
      "  async (input) => asTextContent(await listTasksTool(sessionId, input))",
      ");"
    ].join("\n")
  },
  {
    key: "plan",
    label: "Create visible task",
    lane: "step 01",
    summary: "The first model step must create a task before doing work.",
    trigger: "User asks for a concrete coding/workflow action, so `/api/chat` chooses the workflow agent.",
    conversation: [
      {
        speaker: "User",
        text: "Inspect this Roku project and fix the focused tile border."
      },
      {
        speaker: "Assistant",
        text: "I will first create a visible task, then inspect the relevant SceneGraph files."
      }
    ],
    systemSteps: [
      "`/api/chat` builds MCP tools for this session.",
      "AI SDK `prepareStep` forces `createTask` on step 0.",
      "The MCP server validates the tool input schema.",
      "`workflow-core` writes the task to SQLite so chat and debug panel can show it."
    ],
    result: "A `tasks` row appears immediately: title, status, acceptance criteria, run_id, and sort_order.",
    file: "app/api/chat/route.ts",
    code: [
      "const workflowMcp = await buildMcpWorkflowTools(sessionId, { allowFileEdits });",
      "",
      "const result = await generateText({",
      "  model: getModel(provider, model),",
      "  tools: workflowMcp.tools,",
      "  prepareStep: ({ stepNumber }) =>",
      "    stepNumber === 0",
      "      ? { toolChoice: \"required\", activeTools: [\"createTask\"] }",
      "      : undefined,",
      "  stopWhen: stepCountIs(6),",
      "  system: systemPromptWithMemory",
      "}).finally(() => workflowMcp.close());"
    ].join("\n")
  },
  {
    key: "inspect",
    label: "Read and search files",
    lane: "step 02",
    summary: "The model can inspect the selected workspace through guarded file tools.",
    trigger: "The model needs evidence from the repo before deciding what to change.",
    conversation: [
      {
        speaker: "User",
        text: "The focus ring looks wrong. Find where the tile styling is defined."
      },
      {
        speaker: "Assistant",
        text: "I will search the workspace, read the matching files, and identify the component."
      }
    ],
    systemSteps: [
      "AI SDK selects `findFiles`, `searchFiles`, or `readFile`.",
      "MCP server receives the tool call over stdio.",
      "File tools resolve paths inside the active workspace boundary.",
      "Tool output returns to the model as structured evidence for the next step."
    ],
    result: "The model sees actual file contents instead of guessing, and every read/search appears in `tool_calls`.",
    file: "mcp/workflow-server.ts",
    code: [
      "server.registerTool(",
      "  \"readFile\",",
      "  {",
      "    description: \"Read one text file from the current workspace by relative path.\",",
      "    inputSchema: readWorkspaceFileInputSchema",
      "  },",
      "  async (input) => asTextContent(await readWorkspaceFileTool(sessionId, input))",
      ");",
      "",
      "server.registerTool(",
      "  \"searchFiles\",",
      "  { description: \"Search text files in the current workspace.\", inputSchema: searchWorkspaceFilesInputSchema },",
      "  async (input) => asTextContent(await searchWorkspaceFilesTool(sessionId, input))",
      ");"
    ].join("\n")
  },
  {
    key: "edit",
    label: "Propose or apply edit",
    lane: "step 03",
    summary: "File edits are explicit, permissioned, and workspace-scoped.",
    trigger: "The session is in edit mode and the model has read the target file before modifying it.",
    conversation: [
      {
        speaker: "User",
        text: "Go ahead and make the focus border thicker."
      },
      {
        speaker: "Assistant",
        text: "I found the exact XML attribute and will replace only that text."
      }
    ],
    systemSteps: [
      "Edit permission is passed into the MCP process as `WORKFLOW_MCP_ALLOW_FILE_EDITS`.",
      "If edits are disabled, only proposal tools are exposed.",
      "`replaceInFile` requires exact old text and target path.",
      "The tool writes only inside the selected workspace and returns a changed/not changed result."
    ],
    result: "The codebase changes through a logged MCP tool call, not through hidden model-side filesystem access.",
    file: "lib/mcp-workflow-tools.ts + mcp/workflow-server.ts",
    code: [
      "env: {",
      "  WORKFLOW_MCP_SESSION_ID: sessionId,",
      "  WORKFLOW_MCP_ALLOW_FILE_EDITS: options?.allowFileEdits ? \"true\" : \"false\"",
      "}",
      "",
      "if (allowFileEdits) {",
      "  server.registerTool(",
      "    \"replaceInFile\",",
      "    { inputSchema: replaceInFileInputSchema },",
      "    async (input) => asTextContent(await replaceInFileTool(sessionId, input, { allowFileEdits: true }))",
      "  );",
      "}"
    ].join("\n")
  },
  {
    key: "audit",
    label: "Persist tool evidence",
    lane: "step 04",
    summary: "Every tool call becomes dashboard evidence.",
    trigger: "Any MCP tool succeeds or fails.",
    conversation: [
      {
        speaker: "User",
        text: "How do we know what the agent actually did?"
      },
      {
        speaker: "Assistant",
        text: "The debug panel reads `tool_calls`: tool name, input JSON, output JSON, status, and error."
      }
    ],
    systemSteps: [
      "`workflow-core` wraps each tool in `runLoggedWorkflowTool`.",
      "Success writes input + output + status = success.",
      "Failure writes input + error_message + status = error.",
      "Debug dashboard joins those rows with session, run, tasks, and model usage."
    ],
    result: "The demo can show not just the final answer, but the exact tool trail that produced it.",
    file: "lib/workflow-core.ts",
    code: [
      "async function runLoggedWorkflowTool<TInput, TOutput>(",
      "  sessionId: string,",
      "  toolName: WorkflowToolName,",
      "  input: TInput,",
      "  execute: () => TOutput | Promise<TOutput>",
      ") {",
      "  try {",
      "    const output = await execute();",
      "    recordToolCall({ sessionId, toolName, input, output, status: \"success\" });",
      "    return output;",
      "  } catch (error) {",
      "    const message = error instanceof Error ? error.message : \"Tool execution failed.\";",
      "    recordToolCall({ sessionId, toolName, input, status: \"error\", errorMessage: message });",
      "    throw error;",
      "  }",
      "}"
    ].join("\n")
  }
];

export function McpExplorer({ tools }: { tools: string[] }) {
  const [activeKey, setActiveKey] = useState<McpStepKey>("define");
  const activeStep = mcpSteps.find((step) => step.key === activeKey) ?? mcpSteps[0];

  function selectStep(next: McpStepKey) {
    setActiveKey(next);
    window.requestAnimationFrame(() => {
      document.getElementById("slide-5")?.scrollIntoView({ block: "center" });
    });
  }

  return (
    <div className="deck-memory-explorer deck-mcp-story-explorer">
      <div className="deck-memory-lanes deck-memory-lanes-interactive" aria-label="MCP tool calling steps">
        {mcpSteps.map((step) => (
          <button
            key={step.key}
            type="button"
            className={`deck-memory-lane deck-memory-lane-button ${activeKey === step.key ? "deck-memory-lane-active" : ""}`}
            onClick={() => selectStep(step.key)}
            aria-pressed={activeKey === step.key}
          >
            <span>{step.lane}</span>
            <strong>{step.label}</strong>
            <p>{step.summary}</p>
          </button>
        ))}
      </div>

      <article key={activeStep.key} className="deck-memory-detail deck-mcp-story-detail">
        <div className="deck-memory-detail-head">
          <span>{activeStep.lane}</span>
          <strong>{activeStep.label}</strong>
        </div>

        <div className="deck-memory-detail-grid">
          <section>
            <h3>Trigger</h3>
            <p>{activeStep.trigger}</p>
          </section>
          <section>
            <h3>Result</h3>
            <p>{activeStep.result}</p>
          </section>
          <section>
            <h3>Core file</h3>
            <p>{activeStep.file}</p>
          </section>
        </div>

        <div className="deck-memory-scenario">
          <section className="deck-memory-dialogue" aria-label="Example conversation">
            <h3>Example conversation</h3>
            {activeStep.conversation.map((turn, index) => (
              <div key={`${turn.speaker}-${index}`} className={`deck-memory-bubble deck-memory-bubble-${turn.speaker.toLowerCase()}`}>
                <span>{turn.speaker}</span>
                <p>{turn.text}</p>
              </div>
            ))}
          </section>

          <section className="deck-memory-system-steps" aria-label="System reaction">
            <h3>System reaction</h3>
            {activeStep.systemSteps.map((step, index) => (
              <div key={step} className="deck-memory-system-step">
                <span>{String(index + 1).padStart(2, "0")}</span>
                <p>{step}</p>
              </div>
            ))}
          </section>
        </div>

        <pre>{activeStep.code}</pre>

        <div className="deck-tool-cloud deck-mcp-story-tools">
          {tools.map((tool) => (
            <span key={tool}>{tool}</span>
          ))}
        </div>
      </article>
    </div>
  );
}
