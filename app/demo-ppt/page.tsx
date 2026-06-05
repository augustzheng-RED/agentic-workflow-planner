import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { HashScroll } from "./hash-scroll";
import { SqliteSchemaExplorer } from "./sqlite-schema-explorer";
import "@/app/globals.css";

const stackItems = [
  {
    title: "Next.js 15 + React 19",
    description: "User interface",
    logos: [
      { src: "/demo-ppt/logos/nextjs.png", alt: "Next.js logo" },
      { src: "/demo-ppt/logos/react.png", alt: "React logo" }
    ]
  },
  {
    title: "Vercel AI SDK v5",
    description: "Agent runtime",
    logos: [{ src: "/demo-ppt/logos/vercel-logo-2025.svg", alt: "Vercel logo" }]
  },
  {
    title: "MCP client",
    description: "Tool execution",
    logos: [{ src: "/demo-ppt/logos/model-context-protocol-logo.svg", alt: "Model Context Protocol logo" }]
  },
  {
    title: "better-sqlite3",
    description: "Lightweight SQLite database for local storage",
    logos: [{ src: "/demo-ppt/logos/sqlite.jpeg", alt: "SQLite logo" }]
  },
  {
    title: "brs-engine",
    description: "Roku preview and visual feedback",
    logos: [{ src: "/demo-ppt/logos/brs-roku-logo.png", alt: "Roku logo" }]
  }
] as const;

const runLifecycleFlow = [
  "User Request",
  "Plan",
  "Act",
  "Verify",
  "Persist"
] as const;

const runLifecycleExample = [
  {
    label: "User",
    lines: ["\"Make the play icon smaller\""]
  },
  {
    label: "MCP TOOLS",
    lines: ["createTask", "listTasks", "readFile", "updateTaskStatus", "completeTask","saveSummary"]
  },
  {
    label:"Answer",
    lines: ["\"I have made the play icon smaller. Do you want me to save this change?\""]
  },
  {
    label:"MCP TOOLS",
    lines: ["replaceInFile", "updateTaskStatus", "completeTask","saveSummary"]
  }

] as const;

export default function DemoPptPage() {
  return (
    <main className="deck-app">
      <HashScroll />
      <aside className="deck-nav" aria-label="Slide navigation">
        <Link href="/" className="deck-back-link">
          Back to app
        </Link>
        <a href="#slide-1">Overview</a>
        <a href="#slide-2">System Components</a>
        <a href="#slide-5">Run Lifecycle</a>
        <a href="#slide-6b">Why memory</a>
        <a href="#slide-6c">Long-term memory</a>
        <a href="#slide-6d">Remember vs recall</a>
        <a href="#slide-6e">Retrieval strategies</a>
        <a href="#slide-6f">Our approach</a>
        <a href="#slide-7">SQLite explorer</a>
      </aside>

      <section className="deck-stage" aria-label="Agentic Workflow Framework demo deck">
        <Slide id="slide-1" kicker="Demo deck" title="Agentic Workflow Framework">
          <div className="deck-hero-grid">
            <div className="deck-copy-block deck-copy-block-large">
              <p>
                Most AI assistants can answer.
                Few can continue.
              </p>
              <p>
                This project explores how agents maintain

long-running project context across sessions.

</p>
              <p>
The challenge is not storage.

The challenge is recall.
              </p>
              <div className="deck-pill-row">
                <span>PROJECT MEMORY</span>
                <span>LONG-RUNNING TASKS</span>
                <span>TOOL EXECUTION</span>
                <span>VISUAL FEEDBACK</span>
              </div>
            </div>
            <div className="deck-signal-card">
              <span>Core loop</span>
              <strong>REMEMBER-RECALL-ACT</strong>
              <p>Store project state.

Retrieve relevant history.

Execute with tools.</p>
            </div>
          </div>
        </Slide>

        <Slide id="slide-2" kicker="Stack" title="System Components">
          <div className="deck-stack-grid">
            {stackItems.map((item) => (
              <article key={item.title} className="deck-stack-card deck-stack-card-iconic">
                <div className="deck-stack-icon" aria-hidden="true">
                  <div className={`deck-stack-logo-group ${item.logos.length > 1 ? "deck-stack-logo-group-duo" : ""}`}>
                    {item.logos.map((logo) => (
                      <Image
                        key={logo.src}
                        className="deck-stack-logo-image"
                        src={logo.src}
                        alt={logo.alt}
                        width={160}
                        height={80}
                      />
                    ))}
                  </div>
                </div>
                <strong>{item.title}</strong>
                <p>{item.description}</p>
              </article>
            ))}
          </div>
          <CodePanel
            title="Runtime packages"
            lines={[
              "npm run dev",
            ]}
          />
        </Slide>

        <Slide id="slide-5" kicker="Agent Execution Flow" title="Run Lifecycle">
          <RunLifecycleSlide />
        </Slide>

        <Slide id="slide-6b" kicker="Memory problem" title="Why does an Agent need Memory?">
          <MemoryFailureScene />
        </Slide>

        <Slide id="slide-6c" kicker="Relationship memory" title="Memory Enables Long-Term Relationships.">
          <LongTermRelationshipMemoryScene />
        </Slide>

        <Slide id="slide-6d" kicker="Memory problem" title="Remembering vs Recalling">
          <RememberingVsRecallingScene />
        </Slide>

        <Slide id="slide-6e" kicker="Memory strategy" title="Memory Retrieval Strategies">
          <MemoryRetrievalStrategiesScene />
        </Slide>

        <Slide id="slide-6f" kicker="Hermes Agent" title="Hybrid Memory Strategy">
          <MemoryArchitectureSlide />
        </Slide>

        <Slide id="slide-7" kicker="Storage demo" title="SQLite Memory Explorer">
          <SqliteSchemaExplorer />
        </Slide>

      </section>
    </main>
  );
}

function Slide(props: {
  id: string;
  kicker: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <article id={props.id} className="deck-slide">
      <div className="deck-slide-header">
        <span>{props.kicker}</span>
        <h1>{props.title}</h1>
      </div>
      <div className="deck-slide-body">{props.children}</div>
    </article>
  );
}

function RunLifecycleSlide() {
  return (
    <div className="deck-run-lifecycle" aria-label="How a single user request becomes a workflow run">
      <section className="deck-run-lifecycle-col deck-run-lifecycle-col-main">
        <p className="deck-run-subtitle">Every request becomes a visible workflow.</p>

        <div className="deck-run-flow-simple" aria-label="Simple workflow run flow">
          {runLifecycleFlow.map((step, index) => (
            <div key={step} className="deck-run-flow-simple-item">
              <div className="deck-run-flow-simple-node">{step}</div>
              {index < runLifecycleFlow.length - 1 ? <div className="deck-run-flow-simple-arrow" aria-hidden="true">&darr;</div> : null}
            </div>
          ))}
        </div>
      </section>

      <section className="deck-run-lifecycle-col deck-run-lifecycle-col-side">
        <section className="deck-run-example" aria-label="Example workflow run">
          <h3>Real example</h3>
          <div className="deck-run-example-steps">
            {runLifecycleExample.map((step, index) => (
              <div key={`${step.label}-${index}`} className="deck-run-example-item">
                <div className="deck-run-example-card">
                  <span>{step.label}</span>
                  {step.lines.map((line) => (
                    <strong key={line}>{line}</strong>
                  ))}
                </div>
                {index < runLifecycleExample.length - 1 ? <div className="deck-run-example-arrow" aria-hidden="true">&darr;</div> : null}
              </div>
            ))}
          </div>
        </section>

        <p className="deck-run-takeaway">
          Think.
          <br />
          Act.
          <br />
          Remember.
        </p>
      </section>
    </div>
  );
}

function MemoryFailureScene() {
  return (
    <div className="deck-memory-failure-layout" aria-label="Trip planning memory failure">
      <section className="deck-memory-dialogue-card deck-memory-dialogue-card-before">
        <div className="deck-memory-session-label">Day 1</div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user">
          <span>User</span>
          <p>Plan me a trip to Tokyo.</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-assistant">
          <span>Agent</span>
          <p>Great. How many days, and what kind of pace do you want?</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user">
          <span>User</span>
          <p>Ten days. Tokyo, Kyoto, Osaka. Food first, temples second, no rushed mornings.</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-assistant">
          <span>Agent</span>
          <p>Got it: Tokyo first, then Kyoto, then Osaka. I will keep the route relaxed.</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user deck-memory-chat-row-detail">
          <span>User</span>
          <p>Also remember: hotel near train stations, one free afternoon, and avoid theme parks.</p>
        </div>
      </section>

      <div className="deck-memory-gap" aria-hidden="true">
        <span>3 days later</span>
        <strong>new session</strong>
      </div>

      <section className="deck-memory-dialogue-card deck-memory-dialogue-card-after">
        <div className="deck-memory-session-label">Day 3</div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user">
          <span>User</span>
          <p>Can we change the cities' order for the trip?</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-assistant deck-memory-chat-row-problem">
          <span>Agent</span>
          <p>I don't have any information about a previous trip.</p>
        </div>
        <aside className="deck-memory-problem-card">
          <span>Failure mode</span>
          <strong>The agent can reason, but it cannot continue.</strong>
          <p>The plan existed in the conversation. Without memory, the next session starts from zero.</p>
        </aside>
      </section>
    </div>
  );
}

function LongTermRelationshipMemoryScene() {
  return (
    <div className="deck-memory-relationship-layout" aria-label="Long-term relationship memory example">
      <section className="deck-memory-dialogue-card deck-memory-relationship-card deck-memory-relationship-card-start">
        <div className="deck-memory-session-label">Day 1</div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user">
          <span>User</span>
          <p>My wife's birthday is July 15.</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-assistant">
          <span>Agent</span>
          <p>I will remember that for future planning.</p>
        </div>
      </section>

      <div className="deck-memory-relationship-timeline" aria-hidden="true">
        <span>100 days later</span>
        <span>Or</span>
        <span>100 chats later</span>
      </div>

      <section className="deck-memory-dialogue-card deck-memory-relationship-card deck-memory-relationship-card-return">
        <div className="deck-memory-session-label">Day 100</div>
        <div className="deck-memory-chat-row deck-memory-chat-row-user">
          <span>User</span>
          <p>Help me plan next Sunday.(July 15th)</p>
        </div>
        <div className="deck-memory-chat-row deck-memory-chat-row-assistant">
          <span>Agent</span>
          <p>Hmm...Another game night?</p>
        </div>
        <div className="deck-memory-relationship-question">
          <span>Recall challenge</span>
          <strong>
            <em aria-hidden="true">&rarr;</em> How can the agent remember it?
          </strong>
        </div>
      </section>
    </div>
  );
}

function RememberingVsRecallingScene() {
  return (
    <div className="deck-memory-recall-problem" aria-label="Remembering versus recalling memory problem">
      <section className="deck-memory-recall-thesis">
        <p>The real problem is not remembering.</p>
        <p>The real problem is recalling.</p>
      </section>

      <section className="deck-memory-problem-flow" aria-label="Memory problem flow">
        <span>Memory Problem</span>
        <strong>Store</strong>
        <i aria-hidden="true">&darr;</i>
        <strong>Months Later</strong>
        <i aria-hidden="true">&darr;</i>
        <strong>Recall</strong>
      </section>

      <p className="deck-memory-recall-transition">Different systems solve this problem differently.</p>
    </div>
  );
}

const memoryRetrievalStrategies = [
  {
    title: "Explicit Memory",
    brand: "ChatGPT",
    logos: [{ src: "/demo-ppt/logos/chatgpt.png", alt: "ChatGPT logo" }],
    flow: ["Store", "Always Inject", "Generate"],
    pros: ["Simple", "High Recall", "Low Latency"],
    cons: ["Higher Token Cost", "Context Pollution", "Limited Scalability"]
  },
  {
    title: "Implicit Memory",
    brand: "Claude / OpenClaw",
    logos: [
      { src: "/demo-ppt/logos/claude-ai.svg", alt: "Claude logo" },
      { src: "/demo-ppt/logos/openclaw.jpeg", alt: "OpenClaw logo" }
    ],
    flow: ["Store", "Retrieve on Demand", "Generate"],
    pros: ["Scalable", "Efficient Context Usage", "Lower Cost"],
    cons: ["Retrieval Failures", "More System Complexity"]
  }
] as const;

function MemoryRetrievalStrategiesScene() {
  return (
    <div className="deck-memory-strategies" aria-label="Memory retrieval strategy comparison">
      <div className="deck-memory-strategy-grid">
        {memoryRetrievalStrategies.map((strategy) => (
          <article key={strategy.title} className="deck-memory-strategy-card">
            <div className="deck-memory-strategy-head">
              <span>{strategy.title}</span>
            </div>

            <div className="deck-memory-strategy-flow" aria-label={`${strategy.title} flow`}>
              {strategy.flow.map((step, index) => (
                <div key={step} className="deck-memory-strategy-flow-item">
                  <strong>{step}</strong>
                  {index < strategy.flow.length - 1 ? <i aria-hidden="true">&darr;</i> : null}
                </div>
              ))}
            </div>

            <div className="deck-memory-strategy-lists">
              <section>
                <h3>Pros</h3>
                <ul>
                  {strategy.pros.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
              <section>
                <h3>Cons</h3>
                <ul>
                  {strategy.cons.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="deck-memory-strategy-brand">
              <div className="deck-memory-strategy-logo-stack">
                {strategy.logos.map((logo) => (
                  <img key={logo.src} src={logo.src} alt={logo.alt} />
                ))}
              </div>
              <strong>{strategy.brand}</strong>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

const memoryArchitectureLayers = [
  {
    name: "Hot Memory",
    role: "Project State",
    badge: "Always Available",
    detail: "Project Summary, compacted conversation, Project goals",
    examples: ["Current trip plan", "User preferences", "Ongoing project details", "Active session context"],
    cardBadge: "Always Injected"
  },
  {
    name: "Cold Memory",
    role: "Project History",
    badge: "Retrieved only when needed.",
    detail: "Past sessions, Saved summaries, Archived context",
    examples: ["Previous trip discussions", "Hotel comparisons", "Archived planning details", "Historical conversations"],
    cardBadge: "Retrieved only when needed."
  }
] as const;

function MemoryArchitectureSlide() {
  return (
    <div className="deck-memory-architecture" aria-label="AI agent memory architecture">
      <p className="deck-memory-architecture-subtitle">
        Project state is always visible. Project history is recalled only when needed.
      </p>

      <div className="deck-memory-architecture-main">
        <section className="deck-memory-architecture-diagram" aria-label="Layered memory architecture">
          <div className="deck-memory-architecture-simple-node deck-memory-architecture-agent">Agent</div>
          <i className="deck-memory-architecture-arrow" aria-hidden="true">
            &uarr;
          </i>
          <div className="deck-memory-architecture-simple-node">
            Hot Memory
            <span>Project Snapshot</span>
          </div>
          <i className="deck-memory-architecture-arrow" aria-hidden="true">
            &uarr;
          </i>
          <div className="deck-memory-architecture-simple-node deck-memory-architecture-cold-node">
            Cold Memory
            <span>Project History</span>
          </div>
        </section>

        <section className="deck-memory-architecture-cards" aria-label="Memory layer responsibilities">
          {memoryArchitectureLayers.map((layer) => (
            <article key={layer.name} className="deck-memory-architecture-card">
              <div className="deck-memory-architecture-card-head">
                <div>
                  <span>{layer.name}</span>
                  <strong>{layer.role}</strong>
                </div>
                <em>{layer.cardBadge}</em>
              </div>
              <p>{layer.detail}</p>
              <div className="deck-memory-architecture-examples">
                {layer.examples.map((example) => (
                  <strong key={example}>{example}</strong>
                ))}
              </div>
            </article>
          ))}
        </section>
      </div>

      <p className="deck-memory-architecture-takeaway">
        Prompt = System + Hot Memory + Cold Memory (Optional) + Recent Messages
      </p>
    </div>
  );
}


function CodePanel(props: { title: string; lines: string[] }) {
  return (
    <article className="deck-code-panel">
      <span>{props.title}</span>
      <pre>{props.lines.join("\n")}</pre>
    </article>
  );
}
