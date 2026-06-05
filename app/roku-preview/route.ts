import { NextResponse } from "next/server";

export const runtime = "nodejs";

export function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const packageUrl = requestUrl.searchParams.get("packageUrl") ?? "";
  const isEmbedded = requestUrl.searchParams.get("embed") === "1";

  return new NextResponse(renderPreviewHtml(packageUrl, isEmbedded), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function renderPreviewHtml(packageUrl: string, isEmbedded: boolean) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>brs-engine browser preview</title>
    <style>
      * { box-sizing: border-box; }
      html {
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #0b1118;
      }
      body {
        margin: 0;
        width: 100%;
        min-width: 0;
        height: 100%;
        min-height: 100vh;
        display: grid;
        grid-template-rows: minmax(0, 1fr) auto;
        overflow: hidden;
        background: #0b1118;
        color: #d7e1ee;
        font-family: "Avenir Next", Avenir, "Segoe UI", sans-serif;
      }
      .tv-frame {
        display: grid;
        place-items: center;
        min-width: 0;
        min-height: 0;
        padding: 18px;
      }
      .display-wrap {
        position: relative;
        display: grid;
        width: min(100%, 960px);
        aspect-ratio: 16 / 9;
        place-items: center;
        overflow: hidden;
        border: 1px solid #263241;
        border-radius: 8px;
        background: #000000;
        outline: none;
      }
      #display {
        width: 100%;
        height: 100%;
      }
      #player {
        display: none;
      }
      #stats {
        position: absolute;
        left: 8px;
        top: 8px;
        color: #9fb1c5;
        font: 11px "SFMono-Regular", Consolas, monospace;
      }
      .console {
        display: grid;
        gap: 8px;
        border-top: 1px solid #263241;
        background: #111923;
        padding: 12px 14px;
      }
      .console-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .console-head span {
        color: #9fb1c5;
        font-size: 12px;
      }
      pre {
        max-height: 180px;
        margin: 0;
        overflow: auto;
        color: #b9c7d8;
        font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
        font-size: 11px;
        line-height: 1.45;
        white-space: pre-wrap;
      }
      body.embed {
        height: 100vh;
        grid-template-rows: minmax(0, 1fr);
      }
      body.embed .tv-frame {
        padding: 0;
      }
      body.embed .display-wrap {
        width: 100%;
        height: 100%;
        max-width: none;
        border: 0;
        border-radius: 0;
      }
      body.embed .console {
        display: none;
      }
    </style>
  </head>
  <body class="${isEmbedded ? "embed" : ""}">
    <main class="tv-frame">
      <div class="display-wrap" tabindex="0">
        <canvas id="display" width="1280" height="720"></canvas>
        <video id="player" playsinline muted></video>
        <div id="stats"></div>
      </div>
    </main>
    <section class="console">
      <div class="console-head">
        <strong id="status">Initializing brs-engine</strong>
        <span>brs-engine browser preview</span>
      </div>
      <pre id="logs">Preview booting...</pre>
    </section>
    <script>
      window.__brsLoadErrors = [];
      window.addEventListener("error", (event) => {
        window.__brsLoadErrors.push(event.message || "Unknown script error");
      });
      window.addEventListener("unhandledrejection", (event) => {
        const reason = event.reason && event.reason.message ? event.reason.message : String(event.reason);
        window.__brsLoadErrors.push("Unhandled rejection: " + reason);
      });
      if (typeof window.Worker === "function") {
        const NativeWorker = window.Worker;
        window.Worker = function(url, options) {
          const worker = new NativeWorker(url, options);
          window.dispatchEvent(new CustomEvent("codex-worker-created", { detail: String(url) }));
          worker.addEventListener("error", (event) => {
            window.dispatchEvent(new CustomEvent("codex-worker-error", {
              detail: event.message || "Worker error"
            }));
          });
          worker.addEventListener("messageerror", () => {
            window.dispatchEvent(new CustomEvent("codex-worker-error", {
              detail: "Worker messageerror"
            }));
          });
          return worker;
        };
        window.Worker.prototype = NativeWorker.prototype;
      }
      if (window.HTMLMediaElement && window.HTMLMediaElement.prototype) {
        const nativeCanPlayType = window.HTMLMediaElement.prototype.canPlayType;
        window.HTMLMediaElement.prototype.canPlayType = function(type) {
          const result = nativeCanPlayType ? nativeCanPlayType.call(this, type) : "";
          return result || "";
        };
      }
      if (typeof window.Audio === "function") {
        const NativeAudio = window.Audio;
        window.Audio = function(src) {
          const audio = new NativeAudio(src);
          if (audio && typeof audio.canPlayType === "function") {
            const nativeAudioCanPlayType = audio.canPlayType.bind(audio);
            audio.canPlayType = function(type) {
              const result = nativeAudioCanPlayType(type);
              return result || "";
            };
          }
          return audio;
        };
        window.Audio.prototype = NativeAudio.prototype;
      }
    </script>
    <script src="/api/roku/runtime/brs.api.js"></script>
    <script>
      const packageUrl = ${JSON.stringify(packageUrl)};
      const statusNode = document.getElementById("status");
      const logsNode = document.getElementById("logs");
      const displayWrap = document.querySelector(".display-wrap");
      const logs = ["Preview booting..."];
      let hasStarted = false;
      const previewState = {
        ready: false,
        running: false,
        lastKey: null
      };

      function postToParent(payload) {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(payload, window.location.origin);
        }
      }

      function log(message) {
        logs.push(message);
        logsNode.textContent = logs.slice(-12).join("\\n");
        postToParent({ type: "roku-preview-log", message });
      }

      function setStatus(message) {
        statusNode.textContent = message;
      }

      function publishState() {
        postToParent({
          type: "roku-preview-state",
          ready: previewState.ready,
          running: previewState.running,
          lastKey: previewState.lastKey
        });
      }

      function postScreenshotError(message) {
        postToParent({ type: "roku-preview-screenshot-error", message });
      }

      function captureScreenshot() {
        const display = document.getElementById("display");

        if (!(display instanceof HTMLCanvasElement)) {
          postScreenshotError("Preview canvas is not ready yet.");
          return;
        }

        try {
          const mimeType = "image/jpeg";
          const dataUrl = display.toDataURL(mimeType, 0.92);

          postToParent({
            type: "roku-preview-screenshot",
            dataUrl,
            mimeType,
            width: display.width,
            height: display.height
          });
        } catch (error) {
          postScreenshotError(error instanceof Error ? error.message : "Unable to capture screenshot.");
        }
      }

      window.addEventListener("codex-worker-created", (event) => {
        log("Worker created: " + event.detail);
      });

      window.addEventListener("codex-worker-error", (event) => {
        log("Worker error: " + event.detail);
      });

      function getBrs() {
        if (window.brs) return window.brs;
        if (window.exports && window.exports.brs) return window.exports.brs;
        if (window.module && window.module.exports && window.module.exports.brs) return window.module.exports.brs;
        return undefined;
      }

      function getKeySender() {
        const brs = getBrs();
        if (!brs || typeof brs.sendKeyPress !== "function") {
          throw new Error("brs-engine remote key API is unavailable.");
        }

        return brs;
      }

      function focusDisplay() {
        if (displayWrap instanceof HTMLElement) {
          displayWrap.focus();
        }
      }

      function sendRemoteKey(key, durationMs) {
        const brs = getKeySender();
        focusDisplay();
        brs.sendKeyPress(key, typeof durationMs === "number" ? durationMs : 220);
        previewState.lastKey = key;
        postToParent({ type: "roku-preview-control", key });
        publishState();
      }

      async function runSequence(steps, captureScreenshotAfter) {
        if (!Array.isArray(steps) || steps.length === 0) {
          throw new Error("No preview sequence steps were provided.");
        }

        for (const step of steps) {
          if (!step || typeof step.key !== "string") {
            continue;
          }

          sendRemoteKey(step.key, 220);
          const delayAfterMs =
            typeof step.delayAfterMs === "number" && Number.isFinite(step.delayAfterMs) ? step.delayAfterMs : 350;
          await new Promise((resolve) => window.setTimeout(resolve, Math.max(120, delayAfterMs)));
        }

        if (captureScreenshotAfter) {
          captureScreenshot();
        }

        postToParent({
          type: "roku-preview-script-complete",
          stepCount: steps.length,
          capturedScreenshot: Boolean(captureScreenshotAfter)
        });
      }

      window.addEventListener("message", (event) => {
        if (event.origin !== window.location.origin || !event.data || typeof event.data.type !== "string") {
          return;
        }

        if (event.data.type === "roku-preview-capture-screenshot") {
          captureScreenshot();
          return;
        }

        if (event.data.type === "roku-preview-send-key") {
          try {
            if (typeof event.data.key !== "string") {
              throw new Error("No Roku key was provided.");
            }

            sendRemoteKey(event.data.key, event.data.durationMs);
          } catch (error) {
            log(error instanceof Error ? error.message : "Unable to send remote key.");
          }
          return;
        }

        if (event.data.type === "roku-preview-run-sequence") {
          void runSequence(event.data.steps, event.data.captureScreenshotAfter).catch((error) => {
            log(error instanceof Error ? error.message : "Unable to replay the preview sequence.");
            postToParent({
              type: "roku-preview-script-complete",
              stepCount: Array.isArray(event.data.steps) ? event.data.steps.length : 0,
              capturedScreenshot: false
            });
          });
        }
      });

      async function fetchArrayBuffer(url) {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to fetch " + url + ".");
        return response.arrayBuffer();
      }

      async function preflightAsset(url, label) {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to fetch " + label + " (" + response.status + ").");
        const bytes = await response.arrayBuffer();
        log("Runtime asset ready: " + label + " (" + Math.round(bytes.byteLength / 1024 * 10) / 10 + " KB).");
        return bytes;
      }

      async function boot() {
        try {
          if (!packageUrl) throw new Error("No package URL was provided.");
          if (typeof SharedArrayBuffer === "undefined") {
            log("SharedArrayBuffer is unavailable. brs-engine may require cross-origin isolation.");
          }
          log("Runtime host: " + window.location.origin + ", isolated=" + String(window.crossOriginIsolated));

          const brs = getBrs();
          if (!brs) {
            const scriptErrors = window.__brsLoadErrors && window.__brsLoadErrors.length
              ? " Script error: " + window.__brsLoadErrors.join(" | ")
              : "";
            throw new Error("brs-engine did not expose the browser API." + scriptErrors);
          }

          log("Loaded brs-engine browser API.");
          previewState.ready = true;
          publishState();
          if (typeof brs.subscribe === "function") {
            brs.subscribe("codex-roku-preview", (eventName, payload) => {
              if (eventName === "started") {
                hasStarted = true;
                previewState.running = true;
                publishState();
              }
              if (eventName === "closed") {
                previewState.running = false;
                publishState();
              }
              if (eventName !== "redraw") {
                let formatted = "";
                try {
                  formatted = typeof payload === "string" ? payload.trim() : JSON.stringify(payload);
                } catch {
                  formatted = String(payload);
                }
                log(eventName + ": " + formatted);
              }
            });
          }

          const runtimeOrigin = window.location.origin;
          const commonUrl = runtimeOrigin + "/api/roku/runtime/common.zip";
          const sceneGraphUrl = runtimeOrigin + "/api/roku/runtime/brs-sg.js";
          const workerUrl = runtimeOrigin + "/api/roku/runtime/brs.worker.js";
          const commonZip = await preflightAsset(commonUrl, "common.zip");
          await preflightAsset(sceneGraphUrl, "brs-sg.js");
          await preflightAsset(workerUrl, "brs.worker.js");
          const sceneGraphExtension = brs.SupportedExtension && brs.SupportedExtension.SceneGraph
            ? brs.SupportedExtension.SceneGraph
            : "brs-scenegraph";

          await brs.initialize(
            {
              assets: commonZip,
              displayMode: "720p",
              extensions: new Map([[sceneGraphExtension, sceneGraphUrl]])
            },
            {
              debugToConsole: true,
              libPath: workerUrl
            }
          );

          log("Initialized brs-engine with SceneGraph extension.");
          const packageResponse = await fetch(packageUrl, { cache: "no-store" });
          if (!packageResponse.ok) {
            throw new Error("Package fetch failed with status " + packageResponse.status + ".");
          }

          const packageBuffer = await packageResponse.arrayBuffer();
          log("Fetched channel package (" + Math.round(packageBuffer.byteLength / 1024 * 10) / 10 + " KB).");
          setStatus("Running channel package");
          brs.execute("channel.zip", packageBuffer, { clearDisplayOnExit: false });
          window.setTimeout(() => {
            if (!hasStarted) {
              log("No started event yet; retrying channel launch once.");
              brs.execute("channel.zip", packageBuffer, { clearDisplayOnExit: false });
            }
          }, 4000);
        } catch (error) {
          previewState.ready = false;
          previewState.running = false;
          publishState();
          setStatus("Preview limitation or load error");
          log(error && error.message ? error.message : "Preview failed to load.");
        }
      }

      void boot();
    </script>
  </body>
</html>`;
}
