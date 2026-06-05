import { generateText } from "ai";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { getProjectForSession, updateProject } from "@/lib/db";
import type { ProjectRecord, Provider, WorkflowTask } from "@/lib/types";

const MAX_MEMORY_CHARS = 2400;
const MAX_PROJECT_CONVENTIONS_CHARS = 1200;
const CONVERSATION_WINDOW = 12;

type ConsolidationMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ProjectHotMemoryConsolidationInput = {
  sessionId: string;
  provider: Provider;
  model: string;
  messages: ConsolidationMessage[];
  tasks?: WorkflowTask[];
};

export type ProjectHotMemoryConsolidationResult = {
  project: ProjectRecord;
  hotMemory: string;
  projectUserMemory: string;
};

export async function consolidateProjectHotMemory(
  input: ProjectHotMemoryConsolidationInput
): Promise<ProjectHotMemoryConsolidationResult | null> {
  try {
    const project = getProjectForSession(input.sessionId);

    if (!project) {
      return null;
    }

    const model = getModel(input.provider, input.model);
    const prompt = buildConsolidationPrompt({
      project,
      messages: input.messages,
      tasks: input.tasks ?? []
    });

    const result = await generateText({
      model,
      system: prompt.system,
      messages: [
        {
          role: "user" as const,
          content: prompt.user
        }
      ],
      abortSignal: AbortSignal.timeout(20000)
    });

    const consolidated = parseConsolidationResult(result.text);
    if (!consolidated) {
      return null;
    }

    const nextHotMemory = normalizeMemoryText(consolidated.hotMemory, MAX_MEMORY_CHARS);
    const nextProjectUserMemory = normalizeMemoryText(consolidated.projectUserMemory, MAX_PROJECT_CONVENTIONS_CHARS);

    const updatedProject = updateProject(project.id, {
      hotMemory: nextHotMemory,
      projectUserMemory: nextProjectUserMemory
    });

    return {
      project: updatedProject,
      hotMemory: nextHotMemory,
      projectUserMemory: nextProjectUserMemory
    };
  } catch (error) {
    console.error("Project hot memory consolidation failed:", error);
    return null;
  }
}

function getModel(provider: Provider, model: string) {
  return provider === "openai" ? openai(model) : google(model);
}

function buildConsolidationPrompt(input: {
  project: ProjectRecord;
  messages: ConsolidationMessage[];
  tasks: WorkflowTask[];
}) {
  const conversation = input.messages
    .slice(-CONVERSATION_WINDOW)
    .map((message, index) => `${index + 1}. ${message.role.toUpperCase()}: ${normalizeLineBreaks(message.content)}`)
    .join("\n");
  const activeTasks = input.tasks
    .slice()
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
    .map((task) => `- [${task.status}] ${task.title}${task.description ? ` — ${normalizeLineBreaks(task.description)}` : ""}`)
    .join("\n");

  return {
    system: [
      "You are consolidating durable project memory for a coding assistant.",
      "Rewrite the memory from scratch using the current project memory plus the latest conversation.",
      "",
      "Output requirements:",
      `- Return valid JSON only.`,
      `- Keys: "hotMemory" and "projectUserMemory".`,
      `- "hotMemory" is the project hot memory and must stay under ${MAX_MEMORY_CHARS} characters.`,
      `- "projectUserMemory" is legacy storage for project-scoped collaboration conventions and must stay under ${MAX_PROJECT_CONVENTIONS_CHARS} characters.`,
      "- Keep memory concise, factual, and durable.",
      "- Prefer newer conversation over older memory when they conflict, unless the older item is an explicit long-running plan or a user-stated preference.",
      "- Only preserve user-stated preferences when they are explicitly scoped to this project.",
      "- Do not store global user profile details such as name, timezone, general communication style, broad technical skill level, or pet peeves.",
      "- Preserve long-term plans, open tasks, and commitments even if they were stated earlier.",
      "- Remove transient tool chatter, one-off debug details, and implementation noise unless they change the durable project state.",
      "- Make the memory useful for the next chat, not a transcript.",
      "- If there is no stable new information, keep the old memory with only minimal edits."
    ].join("\n"),
    user: [
      "Current project memory:",
      input.project.hotMemory ?? "Empty",
      "",
      "Current project-scoped collaboration conventions:",
      input.project.projectUserMemory ?? "Empty",
      "",
      "Active project context:",
      `- Project name: ${input.project.name}`,
      `- Workspace: ${input.project.workspacePath}`,
      "",
      "Active tasks:",
      activeTasks.length > 0 ? activeTasks : "None",
      "",
      "Latest conversation:",
      conversation || "No recent conversation."
    ].join("\n")
  };
}

function parseConsolidationResult(text: string) {
  const trimmed = text.trim();
  const jsonText = extractJsonObject(trimmed);

  if (!jsonText) {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonText) as {
      hotMemory?: unknown;
      projectUserMemory?: unknown;
    };

    if (typeof parsed.hotMemory !== "string" || typeof parsed.projectUserMemory !== "string") {
      return null;
    }

    return {
      hotMemory: parsed.hotMemory.trim(),
      projectUserMemory: parsed.projectUserMemory.trim()
    };
  } catch {
    return null;
  }
}

function extractJsonObject(text: string) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start < 0 || end <= start) {
    return null;
  }

  return text.slice(start, end + 1);
}

function normalizeMemoryText(value: string, maxChars: number) {
  const normalized = value.replace(/\r\n/g, "\n").trim();

  if (normalized.length <= maxChars) {
    return normalized;
  }

  return normalized.slice(0, maxChars).trimEnd();
}

function normalizeLineBreaks(value: string) {
  return value.replace(/\r\n/g, "\n").trim();
}
