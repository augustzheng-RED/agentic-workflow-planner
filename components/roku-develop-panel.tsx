"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ImageAttachment } from "@/lib/types";
import type { RokuPackageMetadata } from "@/lib/roku/session-state";

type RokuDevelopPanelProps = {
  sessionId: string | null;
  onScreenshotCaptured: (attachment: ImageAttachment) => void;
  onVerificationPromptPrepared: (prompt: string) => void;
};

type PackageResponse = {
  package?: RokuPackageMetadata;
  error?: string;
};

type RokuRemoteKey =
  | "up"
  | "down"
  | "left"
  | "right"
  | "select"
  | "back"
  | "home"
  | "info"
  | "play"
  | "rev"
  | "fwd";

type RokuSequenceStep = {
  id: string;
  key: RokuRemoteKey;
  recordedAt: string;
  delayAfterMs: number;
};

type PreviewSequenceStep = {
  key: RokuRemoteKey;
  delayAfterMs: number;
};

const defaultStepDelayMs = 350;
const keyLabels: Record<RokuRemoteKey, string> = {
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  select: "OK",
  back: "Back",
  home: "Home",
  info: "Info",
  play: "Play/Pause",
  rev: "Rev",
  fwd: "Fwd"
};

const remoteButtonRows: RokuRemoteKey[][] = [
  ["home", "back", "info"],
  ["up"],
  ["left", "select", "right"],
  ["down"],
  ["rev", "play", "fwd"]
];

export function RokuDevelopPanel({
  sessionId,
  onScreenshotCaptured,
  onVerificationPromptPrepared
}: RokuDevelopPanelProps) {
  const [packageMetadata, setPackageMetadata] = useState<RokuPackageMetadata | null>(null);
  const [status, setStatus] = useState<"idle" | "packing" | "packed" | "loaded" | "error">("idle");
  const [logs, setLogs] = useState<string[]>(["Preview idle."]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [captureKeyboard, setCaptureKeyboard] = useState(false);
  const [sequence, setSequence] = useState<RokuSequenceStep[]>([]);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewRunning, setPreviewRunning] = useState(false);
  const [lastRemoteKey, setLastRemoteKey] = useState<RokuRemoteKey | null>(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const previewFrameRef = useRef<HTMLIFrameElement | null>(null);
  const previewUrl =
    isExpanded && packageMetadata && sessionId && status === "loaded"
      ? `/roku-preview?sessionId=${encodeURIComponent(sessionId)}&packageUrl=${encodeURIComponent(
          packageMetadata.packageUrl
        )}&embed=1&t=${previewKey}`
      : "";

  const canControlPreview = Boolean(previewUrl && status === "loaded" && previewReady);
  const sequenceSummary = useMemo(
    () => (sequence.length > 0 ? sequence.map((step) => keyLabels[step.key]).join(" -> ") : "No path recorded yet."),
    [sequence]
  );

  useEffect(() => {
    function handlePreviewMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) {
        return;
      }

      if (isRokuPreviewLogMessage(event.data)) {
        appendLog(event.data.message);
        return;
      }

      if (isRokuPreviewScreenshotMessage(event.data)) {
        onScreenshotCaptured({
          source: "roku_screenshot",
          dataUrl: event.data.dataUrl,
          mimeType: event.data.mimeType,
          width: event.data.width,
          height: event.data.height,
          createdAt: new Date().toISOString()
        });
        appendLog(`Screenshot captured (${event.data.width}x${event.data.height}).`);
        return;
      }

      if (isRokuPreviewScreenshotErrorMessage(event.data)) {
        appendLog(`Screenshot failed: ${event.data.message}`);
        return;
      }

      if (isRokuPreviewStateMessage(event.data)) {
        setPreviewReady(event.data.ready);
        setPreviewRunning(event.data.running);
        setLastRemoteKey(event.data.lastKey);
        return;
      }

      if (isRokuPreviewControlMessage(event.data)) {
        setLastRemoteKey(event.data.key);
        appendLog(`Remote key: ${keyLabels[event.data.key]}.`);
        return;
      }

      if (isRokuPreviewScriptCompleteMessage(event.data)) {
        setIsReplaying(false);
        appendLog(
          `Recorded path replayed (${event.data.stepCount} step${event.data.stepCount === 1 ? "" : "s"}${
            event.data.capturedScreenshot ? ", screenshot captured" : ""
          }).`
        );
      }
    }

    window.addEventListener("message", handlePreviewMessage);
    return () => window.removeEventListener("message", handlePreviewMessage);
  }, [onScreenshotCaptured]);

  useEffect(() => {
    if (!captureKeyboard || !isExpanded || !canControlPreview) {
      return;
    }

    function handleKeyboardShortcut(event: KeyboardEvent) {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLButtonElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }

      const mappedKey = mapKeyboardShortcut(event);
      if (!mappedKey) {
        return;
      }

      event.preventDefault();
      void sendRemoteKey(mappedKey);
    }

    window.addEventListener("keydown", handleKeyboardShortcut);
    return () => window.removeEventListener("keydown", handleKeyboardShortcut);
  }, [captureKeyboard, isExpanded, canControlPreview, isRecording]);

  async function loadPreview() {
    if (!sessionId) {
      return;
    }

    setStatus("packing");
    setPreviewReady(false);
    setPreviewRunning(false);
    setLastRemoteKey(null);
    setLogs([withTimestamp("Packing selected workspace...")]);

    try {
      const response = await fetch("/api/roku/package", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ sessionId })
      });
      const data: PackageResponse = await response.json();

      if (!response.ok || !data.package) {
        throw new Error(data.error ?? "Failed to package Roku channel.");
      }

      setPackageMetadata(data.package);
      setStatus("loaded");
      setPreviewKey((current) => current + 1);
      appendLog(
        `Packed ${data.package.fileCount} file(s), ${formatBytes(data.package.byteSize)}${
          data.package.manifestTitle ? `, title: ${data.package.manifestTitle}` : ""
        }.`
      );
      data.package.warnings.forEach((warning) => appendLog(`Warning: ${warning}`));
      appendLog("Loading package into brs-engine browser preview...");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to package Roku channel.";
      setStatus("error");
      appendLog(message);
    }
  }

  function toggleExpanded() {
    if (isExpanded && status === "loaded") {
      setStatus(packageMetadata ? "packed" : "idle");
      setCaptureKeyboard(false);
      setPreviewReady(false);
      setPreviewRunning(false);
    }
    setIsExpanded((current) => !current);
  }

  function takeScreenshot() {
    if (!canControlPreview || !previewFrameRef.current?.contentWindow) {
      appendLog("Load the Roku preview before taking a screenshot.");
      return;
    }

    previewFrameRef.current.contentWindow.postMessage({ type: "roku-preview-capture-screenshot" }, window.location.origin);
    appendLog("Requested screenshot from preview.");
  }

  async function sendRemoteKey(key: RokuRemoteKey, options?: { record?: boolean }) {
    if (!canControlPreview || !previewFrameRef.current?.contentWindow) {
      appendLog("Load the Roku preview before sending remote input.");
      return;
    }

    previewFrameRef.current.contentWindow.postMessage(
      { type: "roku-preview-send-key", key, durationMs: 220 },
      window.location.origin
    );

    if (options?.record ?? isRecording) {
      setSequence((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          key,
          recordedAt: new Date().toISOString(),
          delayAfterMs: defaultStepDelayMs
        }
      ]);
    }
  }

  function replaySequence(captureAfterReplay: boolean) {
    if (!canControlPreview || !previewFrameRef.current?.contentWindow) {
      appendLog("Load the Roku preview before replaying a path.");
      return;
    }

    if (sequence.length === 0) {
      appendLog("Record a navigation path first.");
      return;
    }

    setIsReplaying(true);
    previewFrameRef.current.contentWindow.postMessage(
      {
        type: "roku-preview-run-sequence",
        steps: sequence.map<PreviewSequenceStep>((step) => ({
          key: step.key,
          delayAfterMs: step.delayAfterMs
        })),
        captureScreenshotAfter: captureAfterReplay
      },
      window.location.origin
    );
    appendLog(
      `Replaying recorded path (${sequence.length} step${sequence.length === 1 ? "" : "s"})${
        captureAfterReplay ? " and capturing a screenshot" : ""
      }.`
    );
  }

  function clearSequence() {
    setSequence([]);
    appendLog("Cleared the recorded navigation path.");
  }

  function prepareVerificationPrompt() {
    const recentLogs = logs.slice(-8).map((entry) => `- ${stripTimestamp(entry)}`).join("\n");
    const prompt = [
      "Use the attached Roku preview screenshot to verify whether the latest fix succeeded in the brs-engine preview.",
      sequence.length > 0
        ? `Recorded navigation path to reach the target screen:\n${formatSequenceForPrompt(sequence)}`
        : "No recorded navigation path was captured yet.",
      recentLogs ? `Recent preview log tail:\n${recentLogs}` : "",
      "If the fix is not clearly visible, say what is still ambiguous and which next remote steps or code files should be inspected."
    ]
      .filter((section) => section.length > 0)
      .join("\n\n");

    onVerificationPromptPrepared(prompt);
    appendLog("Prepared a verification prompt in the chat composer.");
  }

  function appendLog(message: string) {
    setLogs((current) => [...current.slice(-80), withTimestamp(message)]);
  }

  return (
    <section className="roku-panel" aria-label="Roku Develop Mode">
      <button
        type="button"
        className="roku-toggle"
        aria-expanded={isExpanded}
        onClick={toggleExpanded}
      >
        <span>
          <strong>Roku Develop Mode</strong>
          <small>{isExpanded ? "Preview tools active" : "Open preview tools"}</small>
        </span>
      </button>

      {isExpanded ? (
        <div className="roku-panel-body">
          <p className="roku-panel-copy">
            Pack the selected workspace, drive the preview with recorded remote input, then replay the same path and
            attach a screenshot for agent verification.
          </p>

          <div className="roku-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={() => void loadPreview()}
              disabled={!sessionId || status === "packing"}
            >
              {status === "packing" ? "Loading..." : "Load preview"}
            </button>
            <button type="button" className="secondary-action" onClick={takeScreenshot} disabled={!canControlPreview}>
              Take screenshot
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => setIsRecording((current) => !current)}
              disabled={!canControlPreview}
            >
              {isRecording ? "Stop recording" : "Record path"}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => setCaptureKeyboard((current) => !current)}
              disabled={!canControlPreview}
            >
              {captureKeyboard ? "Stop keyboard capture" : "Capture keyboard"}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => replaySequence(false)}
              disabled={!canControlPreview || sequence.length === 0 || isReplaying}
            >
              {isReplaying ? "Replaying..." : "Replay path"}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => replaySequence(true)}
              disabled={!canControlPreview || sequence.length === 0 || isReplaying}
            >
              Replay + screenshot
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={prepareVerificationPrompt}
              disabled={sequence.length === 0 && logs.length === 0}
            >
              Draft verify prompt
            </button>
          </div>

          <div className="roku-status-row">
            <span className={`roku-mode-pill ${canControlPreview ? "roku-mode-pill-ready" : ""}`}>
              {canControlPreview ? "Preview ready" : "Preview not ready"}
            </span>
            <span className={`roku-mode-pill ${previewRunning ? "roku-mode-pill-ready" : ""}`}>
              {previewRunning ? "Channel running" : "Waiting for app start"}
            </span>
            <span className={`roku-mode-pill ${isRecording ? "roku-mode-pill-ready" : ""}`}>
              {isRecording ? "Recording path" : "Record off"}
            </span>
            <span className={`roku-mode-pill ${captureKeyboard ? "roku-mode-pill-ready" : ""}`}>
              {captureKeyboard ? "Keyboard shortcuts on" : "Keyboard shortcuts off"}
            </span>
            {lastRemoteKey ? <span className="roku-mode-pill">Last key: {keyLabels[lastRemoteKey]}</span> : null}
          </div>

          {packageMetadata ? (
            <div className="roku-package-meta">
              <span>{packageMetadata.fileCount} files</span>
              <span>{formatBytes(packageMetadata.byteSize)}</span>
              <span>{packageMetadata.hasSceneGraph ? "SceneGraph" : "BrightScript"}</span>
            </div>
          ) : null}

          <div className="roku-remote-section">
            <div className="roku-remote-panel">
              <div className="roku-debug-head">
                <strong>Remote Control</strong>
                <span>Arrow keys, Enter, Backspace, Esc, Home, PgUp, PgDn, P, I</span>
              </div>
              <div className="roku-remote-grid">
                {remoteButtonRows.map((row, rowIndex) => (
                  <div className="roku-remote-row" key={`remote-row-${rowIndex}`}>
                    {row.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className={`roku-remote-button ${
                          key === "select" ? "roku-remote-button-primary" : ""
                        }`}
                        onClick={() => void sendRemoteKey(key)}
                        disabled={!canControlPreview}
                      >
                        {keyLabels[key]}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="roku-sequence-panel">
              <div className="roku-debug-head">
                <strong>Recorded Path</strong>
                <span>{sequence.length} steps</span>
              </div>
              <p className="roku-sequence-summary">{sequenceSummary}</p>
              <div className="roku-sequence-list">
                {sequence.length > 0 ? (
                  sequence.map((step, index) => (
                    <span key={step.id}>
                      {index + 1}. {keyLabels[step.key]}
                    </span>
                  ))
                ) : (
                  <span>Press Record path, then drive the preview to the exact screen you want the agent to verify.</span>
                )}
              </div>
              <button
                type="button"
                className="secondary-action"
                onClick={clearSequence}
                disabled={sequence.length === 0}
              >
                Clear path
              </button>
            </div>
          </div>

          <div className="roku-preview-shell">
            {previewUrl ? (
              <iframe
                key={previewUrl}
                ref={previewFrameRef}
                title="brs-engine browser preview"
                src={previewUrl}
                className="roku-preview-frame"
                scrolling="no"
              />
            ) : (
              <div className="roku-preview-empty">Preview is closed.</div>
            )}
          </div>

          <div className="roku-debug-console">
            <div className="roku-debug-head">
              <strong>Debug console</strong>
              <span>{status}</span>
            </div>
            <pre>
              {logs.map((log, index) => (
                <span key={`${log}-${index}`}>{log}</span>
              ))}
            </pre>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function mapKeyboardShortcut(event: KeyboardEvent): RokuRemoteKey | null {
  switch (event.key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "Enter":
    case " ":
      return "select";
    case "Backspace":
    case "Escape":
      return "back";
    case "Home":
      return "home";
    case "PageUp":
      return "rev";
    case "PageDown":
      return "fwd";
    case "p":
    case "P":
      return "play";
    case "i":
    case "I":
      return "info";
    default:
      return null;
  }
}

function formatSequenceForPrompt(sequence: RokuSequenceStep[]) {
  return sequence.map((step, index) => `${index + 1}. ${keyLabels[step.key]}`).join("\n");
}

function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function withTimestamp(message: string) {
  return `${new Date().toLocaleTimeString()} ${message}`;
}

function stripTimestamp(value: string) {
  return value.replace(/^\d{1,2}:\d{2}:\d{2}\s*[AP]M?\s*/i, "").trim();
}

function isRokuPreviewLogMessage(value: unknown): value is { type: "roku-preview-log"; message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "message" in value &&
    value.type === "roku-preview-log" &&
    typeof value.message === "string"
  );
}

function isRokuPreviewScreenshotMessage(
  value: unknown
): value is { type: "roku-preview-screenshot"; dataUrl: string; mimeType: string; width: number; height: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "dataUrl" in value &&
    "mimeType" in value &&
    "width" in value &&
    "height" in value &&
    value.type === "roku-preview-screenshot" &&
    typeof value.dataUrl === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.width === "number" &&
    typeof value.height === "number"
  );
}

function isRokuPreviewScreenshotErrorMessage(
  value: unknown
): value is { type: "roku-preview-screenshot-error"; message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "message" in value &&
    value.type === "roku-preview-screenshot-error" &&
    typeof value.message === "string"
  );
}

function isRokuPreviewStateMessage(
  value: unknown
): value is { type: "roku-preview-state"; ready: boolean; running: boolean; lastKey: RokuRemoteKey | null } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "ready" in value &&
    "running" in value &&
    "lastKey" in value &&
    value.type === "roku-preview-state" &&
    typeof value.ready === "boolean" &&
    typeof value.running === "boolean" &&
    (value.lastKey === null || typeof value.lastKey === "string")
  );
}

function isRokuPreviewControlMessage(
  value: unknown
): value is { type: "roku-preview-control"; key: RokuRemoteKey } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "key" in value &&
    value.type === "roku-preview-control" &&
    typeof value.key === "string"
  );
}

function isRokuPreviewScriptCompleteMessage(
  value: unknown
): value is { type: "roku-preview-script-complete"; stepCount: number; capturedScreenshot: boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "stepCount" in value &&
    "capturedScreenshot" in value &&
    value.type === "roku-preview-script-complete" &&
    typeof value.stepCount === "number" &&
    typeof value.capturedScreenshot === "boolean"
  );
}
