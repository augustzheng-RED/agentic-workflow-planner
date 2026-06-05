"use client";

import { useState } from "react";

type ColdMemoryPaneKey = "query" | "rows" | "score" | "sort" | "example";

const panes: Array<{
  key: ColdMemoryPaneKey;
  label: string;
  summary: string;
  title: string;
  kicker: string;
  body: string;
  code?: string;
}> = [
  {
    key: "query",
    label: "Query keywords",
    summary: "Tokenize the current request first.",
    title: "Start from the live user request",
    kicker: "Step 1",
    body:
      "Cold retrieval starts by turning the current query into normalized keywords. This is deterministic string processing, not an embedding search and not an LLM reranker.",
    code: [
      "const queryKeywords = buildKeywordList(query);",
      "",
      "// e.g. \"Do you know my Dec trip plan?\"",
      "// -> [\"know\", \"dec\", \"trip\", \"plan\"]"
    ].join("\n")
  },
  {
    key: "rows",
    label: "session_search rows",
    summary: "Load project-scoped candidates.",
    title: "Pull candidate rows for the active project",
    kicker: "Step 2",
    body:
      "The matcher loads `session_search` rows only for the current project, excludes the current session, and treats those rows as the retrieval candidate pool.",
    code: [
      "const rows = selectSessionSearchByProject.all(projectId);",
      "",
      "return rows",
      "  .filter((row) => row.session_id !== excludeSessionId)"
    ].join("\n")
  },
  {
    key: "score",
    label: "Score each row",
    summary: "keywords_json + fallback text + recency.",
    title: "Score rows with deterministic overlap rules",
    kicker: "Step 3",
    body:
      "Each row first uses persisted `keywords_json`, then falls back to tokenizing `title + summary`. The script computes keyword overlap, title overlap, and a small recency bonus.",
    code: [
      "const persistedKeywords = parseKeywordJson(row.keywords_json);",
      "const fallbackKeywords = tokenizeKeywords(`${row.title}\\n${row.summary}`);",
      "const rowKeywords = new Set([...persistedKeywords, ...fallbackKeywords]);",
      "",
      "const overlap = queryKeywords.filter((keyword) => rowKeywords.has(keyword)).length;",
      "const titleOverlap = queryKeywords.filter((keyword) => titleTokens.has(keyword)).length;",
      "const score = overlap * 10 + titleOverlap * 4 + recencyScore(row.updated_at);"
    ].join("\n")
  },
  {
    key: "sort",
    label: "Sort + limit",
    summary: "Keep only the top prompt candidates.",
    title: "Drop zero-score rows, then keep the best few",
    kicker: "Step 4",
    body:
      "The retriever does not blindly take the newest rows. It removes rows with zero match score, sorts by score descending, uses recency only as a tiebreaker, then truncates to the prompt limit.",
    code: [
      "return rows",
      "  .filter((row) => row.score > 0)",
      "  .sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt))",
      "  .slice(0, 4);"
    ].join("\n")
  }
];

const examples = [
  {
    label: "Travel plan",
    query: "Do you know my Dec trip plan?",
    candidate:
      "title: The company Christmas party is scheduled for December 23...\nkeywords_json: [\"dec\", \"trip\", \"bedford\", \"party\", \"plan\"]\nsummary: Request: Dec trip planning\nKey details:\n- flying preferred\n- Halifax target",
    explanation:
      "This row overlaps on `dec`, `trip`, and `plan`, plus its title is also about the December trip. It gets a high score and survives the cutoff."
  },
  {
    label: "Ski day",
    query: "What was the version with the ski day?",
    candidate:
      "title: ah my girlfriend wants to join! maybe add 1 day for skiing?\nkeywords_json: [\"ski\", \"day\", \"trip\", \"girlfriend\", \"one-way\"]\nsummary: Request: add ski day\nKey details:\n- 5-day one-way trip\n- Day 3 ski day",
    explanation:
      "This row wins because `ski` and `day` hit directly, and the summary contains the exact plan variation the user is asking to recall."
  },
  {
    label: "Filtered out",
    query: "Do you know my Dec trip plan?",
    candidate:
      "title: Refactor Roku preview packaging\nkeywords_json: [\"roku\", \"preview\", \"packaging\", \"manifest\"]\nsummary: Request: preview packaging fix\nKey details:\n- manifest validation\n- screenshot flow",
    explanation:
      "Even if this row is newer, it has no overlapping travel keywords, so its score is 0 and it gets filtered out before sorting."
  }
];

export function ColdMemoryExplorer() {
  const [activePane, setActivePane] = useState<ColdMemoryPaneKey>("query");
  const [exampleIndex, setExampleIndex] = useState(0);
  const activePaneConfig = panes.find((pane) => pane.key === activePane) ?? panes[0];
  const activeExample = examples[exampleIndex] ?? examples[0];

  return (
    <div className="deck-memory-explorer">
      <div className="deck-memory-lanes deck-memory-lanes-interactive">
        {panes.map((pane) => (
          <button
            key={pane.key}
            type="button"
            className={`deck-memory-lane deck-memory-lane-button ${
              activePane === pane.key ? "deck-memory-lane-active" : ""
            }`}
            onClick={() => setActivePane(pane.key)}
            aria-pressed={activePane === pane.key}
          >
            <span>retrieval step</span>
            <strong>{pane.label}</strong>
            <p>{pane.summary}</p>
          </button>
        ))}

        <button
          type="button"
          className={`deck-memory-lane deck-memory-lane-button ${
            activePane === "example" ? "deck-memory-lane-active" : ""
          }`}
          onClick={() => setActivePane("example")}
          aria-pressed={activePane === "example"}
        >
          <span>examples</span>
          <strong>Example</strong>
          <p>Open concrete candidate rows and see why they win or lose.</p>
        </button>
      </div>

      {activePane === "example" ? (
        <article className="deck-memory-detail">
          <div className="deck-memory-detail-head">
            <span>example</span>
            <strong>{activeExample.label}</strong>
          </div>

          <div className="deck-memory-detail-grid">
            <section>
              <h3>Query</h3>
              <p>{activeExample.query}</p>
            </section>
            <section>
              <h3>Why it matters</h3>
              <p>{activeExample.explanation}</p>
            </section>
          </div>

          <div className="deck-memory-example-card">
            <div className="deck-memory-example-head">
              <h3>Candidate row</h3>
              <div className="deck-memory-example-nav">
                <button
                  type="button"
                  className="deck-memory-example-button"
                  onClick={() => setExampleIndex((current) => (current - 1 + examples.length) % examples.length)}
                >
                  Prev
                </button>
                <span>
                  {exampleIndex + 1} / {examples.length}
                </span>
                <button
                  type="button"
                  className="deck-memory-example-button"
                  onClick={() => setExampleIndex((current) => (current + 1) % examples.length)}
                >
                  Next
                </button>
              </div>
            </div>
            <pre>{activeExample.candidate}</pre>
          </div>
        </article>
      ) : (
        <article className="deck-memory-detail">
          <div className="deck-memory-detail-head">
            <span>{activePaneConfig.kicker}</span>
            <strong>{activePaneConfig.title}</strong>
          </div>

          <div className="deck-memory-detail-grid deck-memory-detail-grid-single">
            <section>
              <h3>What happens</h3>
              <p>{activePaneConfig.body}</p>
            </section>
          </div>

          <pre>{activePaneConfig.code}</pre>
        </article>
      )}
    </div>
  );
}
