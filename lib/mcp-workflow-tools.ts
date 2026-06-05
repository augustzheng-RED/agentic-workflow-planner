import { experimental_createMCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { join } from "node:path";

export async function buildMcpWorkflowTools(sessionId: string, options?: { allowFileEdits?: boolean }) {
  const transport = new Experimental_StdioMCPTransport({
    command: join(process.cwd(), "node_modules", ".bin", "tsx"),
    args: [join(process.cwd(), "mcp", "workflow-server.ts")],
    cwd: process.cwd(),
    env: {
      WORKFLOW_MCP_SESSION_ID: sessionId,
      WORKFLOW_MCP_ALLOW_FILE_EDITS: options?.allowFileEdits ? "true" : "false"
    }
  });
  const client = await experimental_createMCPClient({
    name: "agentic-workflow-planner",
    version: "0.1.0",
    transport
  });

  return {
    tools: await client.tools(),
    close: () => client.close()
  };
}
