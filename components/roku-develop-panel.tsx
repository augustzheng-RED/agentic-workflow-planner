"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageAttachment } from "@/lib/types";
import type { RokuPackageMetadata } from "@/lib/roku/session-state";

type RokuDevelopPanelProps = {
  sessionId: string | null;
  onScreenshotCaptured: (attachment: ImageAttachment) => void;
};

type PackageResponse = {
  package?: RokuPackageMetadata;
  error?: string;
};

export function RokuDevelopPanel({ sessionId, onScreenshotCaptured }: RokuDevelopPanelProps) {
  const [packageMetadata, setPackageMetadata] = useState<RokuPackageMetadata | null>(null);
  const [status, setStatus] = useState<"idle" | "packing" | "packed" | "loaded" | "error">("idle");
  const [logs, setLogs] = useState<string[]>(["Preview idle."]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const previewFrameRef = useRef<HTMLIFrameElement | null>(null);
  const previewUrl =
    isExpanded && packageMetadata && sessionId && status === "loaded"
      ? `/roku-preview?sessionId=${encodeURIComponent(sessionId)}&packageUrl=${encodeURIComponent(
          packageMetadata.packageUrl
        )}&embed=1&t=${previewKey}`
      : "";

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
      }
    }

    window.addEventListener("message", handlePreviewMessage);
    return () => window.removeEventListener("message", handlePreviewMessage);
  }, [onScreenshotCaptured]);

  async function loadPreview() {
    if (!sessionId) {
      return;
    }

    setStatus("packing");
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
    }
    setIsExpanded((current) => !current);
  }

  function takeScreenshot() {
    if (!previewUrl || status !== "loaded" || !previewFrameRef.current?.contentWindow) {
      appendLog("Load the Roku preview before taking a screenshot.");
      return;
    }

    previewFrameRef.current.contentWindow.postMessage({ type: "roku-preview-capture-screenshot" }, window.location.origin);
    appendLog("Requested screenshot from preview.");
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
            Pack the selected workspace first, then load it into the brs-engine browser preview.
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
            <button type="button" className="secondary-action" onClick={takeScreenshot}>
              Take screenshot
            </button>
          </div>

          {packageMetadata ? (
            <div className="roku-package-meta">
              <span>{packageMetadata.fileCount} files</span>
              <span>{formatBytes(packageMetadata.byteSize)}</span>
              <span>{packageMetadata.hasSceneGraph ? "SceneGraph" : "BrightScript"}</span>
            </div>
          ) : null}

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
