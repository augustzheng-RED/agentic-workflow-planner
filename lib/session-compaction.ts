import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { generateText } from "ai";
import {
  getSessionPayload,
  markMessagesCompactedThroughSequence,
  saveSessionSummary
} from "@/lib/db";
import type { ChatMessage, Provider, SessionRecord } from "@/lib/types";

export const SESSION_RAW_MESSAGE_LIMIT = 12;
export const SESSION_RAW_MESSAGE_RETAIN = 8;
const MAX_SESSION_SUMMARY_CHARS = 2200;

export async function compactSessionIfNeeded(input: {
  sessionId: string;
  provider: Provider;
  model: string;
}): Promise<SessionRecord | null> {
  const payload = getSessionPayload(input.sessionId);
  const rawMessages = payload.messages.filter((message) => !message.compacted);

  if (rawMessages.length <= SESSION_RAW_MESSAGE_LIMIT) {
    return null;
  }

  const messagesToCompact = rawMessages.slice(0, rawMessages.length - SESSION_RAW_MESSAGE_RETAIN);
  const lastCompactedMessage = messagesToCompact.at(-1);

  if (!lastCompactedMessage) {
    return null;
  }

  const nextSummary = await buildSessionSummary({
    provider: input.provider,
    model: input.model,
    existingSummary: payload.session.summary,
    messagesToCompact
  });

  if (!nextSummary) {
    return null;
  }

  const session = saveSessionSummary(input.sessionId, nextSummary);
  markMessagesCompactedThroughSequence(input.sessionId, lastCompactedMessage.sequence);
  return session;
}

function getModel(provider: Provider, model: string) {
  return provider === "openai" ? openai(model) : google(model);
}

async function buildSessionSummary(input: {
  provider: Provider;
  model: string;
  existingSummary: string | null;
  messagesToCompact: ChatMessage[];
}) {
  try {
    const prompt = buildSummaryPrompt(input.existingSummary, input.messagesToCompact);
    const result = await generateText({
      model: getModel(input.provider, input.model),
      system: [
        "You are compressing a single chat session into a rolling summary.",
        "Preserve durable session-local context for the next turn.",
        "Keep the summary concise, factual, and easy to append to later.",
        "Include user goals, concrete decisions, constraints, files discussed, and unresolved follow-ups when relevant.",
        "Do not invent facts.",
        "Do not include tool chatter unless it changed the session state.",
        `Return plain text only, under ${MAX_SESSION_SUMMARY_CHARS} characters.`
      ].join("\n"),
      messages: [
        {
          role: "user",
          content: prompt
        }
      ],
      abortSignal: AbortSignal.timeout(20000)
    });

    return normalizeSummary(result.text);
  } catch (error) {
    console.error("Session compaction failed:", error);
    return null;
  }
}

function buildSummaryPrompt(existingSummary: string | null, messagesToCompact: ChatMessage[]) {
  const transcript = messagesToCompact
    .map((message) => {
      const body = message.content.trim().length > 0 ? message.content.trim() : "[No text content]";
      const imageNote = message.imageAttachment ? " [Image attached]" : "";
      return `${message.sequence}. ${message.role.toUpperCase()}: ${body}${imageNote}`;
    })
    .join("\n\n");

  return [
    "Existing session summary:",
    existingSummary?.trim() || "None",
    "",
    "Older session messages to fold into the summary:",
    transcript,
    "",
    "Rewrite the session summary from scratch so it can replace the old one."
  ].join("\n");
}

function normalizeSummary(value: string) {
  const normalized = value.replace(/\r\n/g, "\n").trim();

  if (!normalized) {
    return null;
  }

  if (normalized.length <= MAX_SESSION_SUMMARY_CHARS) {
    return normalized;
  }

  return normalized.slice(0, MAX_SESSION_SUMMARY_CHARS).trimEnd();
}
