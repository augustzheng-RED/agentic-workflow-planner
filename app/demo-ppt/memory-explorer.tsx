"use client";

import { useState } from "react";

type MemoryKey = "compaction" | "hot" | "cold";

const memoryFlows: Array<{
  key: MemoryKey;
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
  scaleNote?: string;
  code: string;
}> = [
  {
    key: "compaction",
    label: "Session compaction",
    lane: "warm lane",
    summary: "Keeps long chats small while preserving local context.",
    trigger: "After a run finishes, if the session has more than 12 uncompacted raw messages.",
    conversation: [
      {
        speaker: "User",
        text: "Let's tune the Roku home page. First make the hero row shorter."
      },
      {
        speaker: "Assistant",
        text: "I updated the hero row and recorded the task."
      },
      {
        speaker: "User",
        text: "Now adjust focus states, then preview it and keep the current grid behavior."
      },
      {
        speaker: "Assistant",
        text: "Preview passed. The latest discussion now pushes this session over 12 raw messages."
      }
    ],
    systemSteps: [
      "After the assistant answer is persisted, `compactSessionIfNeeded` reloads the session payload.",
      "It counts uncompacted `messages` rows. Count is now 13, above `SESSION_RAW_MESSAGE_LIMIT = 12`.",
      "It summarizes the oldest 5 messages because the app keeps the latest 8 raw messages.",
      "It writes the rolling summary to `sessions.summary` and marks older rows as `messages.compacted = 1`."
    ],
    result:
      "Next prompt = base prompt + `sessions.summary` for older context + the latest 8 raw messages for exact recent details.",
    code: [
      "const rawMessages = payload.messages.filter((message) => !message.compacted);",
      "",
      "if (rawMessages.length <= SESSION_RAW_MESSAGE_LIMIT) {",
      "  return null;",
      "}",
      "",
      "const messagesToCompact = rawMessages.slice(",
      "  0,",
      "  rawMessages.length - SESSION_RAW_MESSAGE_RETAIN",
      ");",
      "",
      "saveSessionSummary(sessionId, nextSummary);",
      "markMessagesCompactedThroughSequence(sessionId, lastCompactedMessage.sequence);"
    ].join("\n")
  },
  {
    key: "hot",
    label: "Project hot memory",
    lane: "hot lane",
    summary: "Stores stable project facts that should be present every turn.",
    trigger: "After each successful run when the session is attached to a project.",
    conversation: [
      {
        speaker: "User",
        text: "For this Roku channel, keep the home grid at 5 columns. Use #23a77d as the brand accent unless I say otherwise."
      },
      {
        speaker: "Assistant",
        text: "Got it. I will preserve the 5-column grid and green accent for this project."
      },
      {
        speaker: "User",
        text: "Also, when you edit Roku XML, keep the existing component names stable."
      }
    ],
    systemSteps: [
      "The run completes and `activeProject` exists, so hot-memory consolidation is allowed.",
      "`consolidateProjectHotMemory` receives the latest conversation window and current task list.",
      "The model rewrites durable facts into JSON: `hotMemory` and `projectUserMemory`.",
      "`updateProject` persists the result into `projects.hot_memory` and `projects.project_user_memory`."
    ],
    result:
      "Future turns in the same project get these facts injected before the model answers, even if the current session is new.",
    code: [
      "if (activeProject) {",
      "  const memoryUpdate = await consolidateProjectHotMemory({",
      "    sessionId,",
      "    provider,",
      "    model,",
      "    messages: payload.messages.map(({ role, content }) => ({ role, content })),",
      "    tasks: payload.tasks",
      "  });",
      "",
      "  updateProject(project.id, {",
      "    hotMemory: nextHotMemory,",
      "    projectUserMemory: nextProjectUserMemory",
      "  });",
      "}"
    ].join("\n")
  },
  {
    key: "cold",
    label: "Cold memory retrieval",
    lane: "cold lane",
    summary: "Pulls relevant history only when the user asks for prior context.",
    trigger: "Before prompt assembly, when the user request contains history/follow-up cues or is short and ambiguous in a fresh chat.",
    conversation: [
      {
        speaker: "User",
        text: "New chat. Continue what we left pending last time for the Roku preview."
      },
      {
        speaker: "Assistant",
        text: "I found prior project history: preview packaging worked, but focus styling and screenshot validation were still pending."
      },
      {
        speaker: "User",
        text: "Great, start with the focus styling."
      }
    ],
    systemSteps: [
      "Before prompt assembly, `getColdMemoryDecision` scans the user request.",
      "The phrase \"last time\" / \"continue\" matches the explicit history cue regex.",
      "The app queries `session_search` for the active project, excluding the current session.",
      "Up to 4 hits are injected into the system prompt as historical context, not guaranteed truth."
    ],
    result:
      "The model can resume the old work without the user manually re-explaining it, while still checking current files before acting.",
    scaleNote:
      "Now: latest 80 `session_search` rows. Score: keyword overlap + title overlap + recency. Larger scale: SQLite FTS5, then embeddings / vector search.",
    code: [
      "const decision = getColdMemoryDecision(userRequest, messageCount);",
      "",
      "if (!decision.triggered) {",
      "  return emptyColdMemoryDebug(userRequest, decision.reason);",
      "}",
      "",
      "const hits = findProjectColdMemory(project.id, userRequest, {",
      "  excludeSessionId: sessionId,",
      "  limit: 4",
      "});"
    ].join("\n")
  }
];

export function MemoryExplorer() {
  const [activeKey, setActiveKey] = useState<MemoryKey>("compaction");
  const activeFlow = memoryFlows.find((flow) => flow.key === activeKey) ?? memoryFlows[0];

  return (
    <div className="deck-memory-explorer">
      <div className="deck-memory-lanes deck-memory-lanes-interactive">
        {memoryFlows.map((flow) => (
          <button
            key={flow.key}
            type="button"
            className={`deck-memory-lane deck-memory-lane-button ${
              activeKey === flow.key ? "deck-memory-lane-active" : ""
            }`}
            onClick={() => setActiveKey(flow.key)}
            aria-pressed={activeKey === flow.key}
          >
            <span>{flow.lane}</span>
            <strong>{flow.label}</strong>
            <p>{flow.summary}</p>
          </button>
        ))}
      </div>

      <article key={activeFlow.key} className="deck-memory-detail">
        <div className="deck-memory-detail-head">
          <span>{activeFlow.lane}</span>
          <strong>{activeFlow.label}</strong>
        </div>

        <div className="deck-memory-detail-grid">
          <section>
            <h3>Trigger</h3>
            <p>{activeFlow.trigger}</p>
          </section>
          <section>
            <h3>Stored result</h3>
            <p>{activeFlow.result}</p>
          </section>
          {activeFlow.scaleNote ? (
            <section>
              <h3>Scale answer</h3>
              <p>{activeFlow.scaleNote}</p>
            </section>
          ) : null}
        </div>

        <div className="deck-memory-scenario">
          <section className="deck-memory-dialogue" aria-label="Example conversation">
            <h3>Example conversation</h3>
            {activeFlow.conversation.map((turn, index) => (
              <div key={`${turn.speaker}-${index}`} className={`deck-memory-bubble deck-memory-bubble-${turn.speaker.toLowerCase()}`}>
                <span>{turn.speaker}</span>
                <p>{turn.text}</p>
              </div>
            ))}
          </section>

          <section className="deck-memory-system-steps" aria-label="System reaction">
            <h3>System reaction</h3>
            {activeFlow.systemSteps.map((step, index) => (
              <div key={step} className="deck-memory-system-step">
                <span>{String(index + 1).padStart(2, "0")}</span>
                <p>{step}</p>
              </div>
            ))}
          </section>
        </div>

        <pre>{activeFlow.code}</pre>
      </article>
    </div>
  );
}
