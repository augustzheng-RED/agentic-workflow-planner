import { errorResponse, getErrorMessage, jsonResponse } from "@/lib/api/http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);
const requestSchema = z.object({
  prompt: z.string().min(1).optional()
});

export async function POST(request: Request) {
  if (process.platform !== "darwin") {
    return errorResponse("Native folder selection is currently supported only on macOS.");
  }

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = requestSchema.safeParse(body);
    const prompt = parsed.success ? parsed.data.prompt ?? "Choose a workspace folder for this session" : "Choose a workspace folder for this session";
    const { stdout } = await execFileAsync(
      "osascript",
      [
        "-e",
        `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)})`
      ],
      {
        timeout: 120000
      }
    );
    const selectedPath = normalizeSelectedPath(stdout.trim());

    if (!selectedPath) {
      return errorResponse("No folder was selected.");
    }

    return jsonResponse({
      workspacePath: selectedPath
    });
  } catch (error) {
    const message = getErrorMessage(error, "Folder selection was cancelled.");
    const status = /User canceled|cancel/i.test(message) ? 400 : 500;

    return errorResponse(message, status);
  }
}

function normalizeSelectedPath(path: string) {
  if (path === "/") {
    return path;
  }

  return path.replace(/\/+$/, "");
}
