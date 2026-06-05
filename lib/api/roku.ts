import {
  getRokuRuntimeAssetContentType,
  isRokuRuntimeAsset,
  readRokuRuntimeAsset
} from "@/lib/roku/runtime-assets";
import { getRokuPackagePath } from "@/lib/roku/session-state";
import { readFile, stat } from "node:fs/promises";
import { errorResponse } from "@/lib/api/http";

export async function createRokuPackageDownloadResponse(sessionId: string) {
  const packagePath = getRokuPackagePath(sessionId);

  try {
    const [file, fileStats] = await Promise.all([readFile(packagePath), stat(packagePath)]);

    return new Response(file, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(fileStats.size),
        "Content-Disposition": `inline; filename="${sessionId}-channel.zip"`,
        "Cache-Control": "no-store"
      }
    });
  } catch {
    return errorResponse("No Roku package has been generated for this session.", 404);
  }
}

export async function createRokuRuntimeAssetResponse(rawAsset: string) {
  const asset = normalizeRokuRuntimeAssetName(rawAsset);

  if (!isRokuRuntimeAsset(asset)) {
    return errorResponse("Unknown Roku runtime asset.", 404);
  }

  const file = await readRokuRuntimeAsset(asset);

  return new Response(file, {
    headers: {
      "Content-Type": getRokuRuntimeAssetContentType(asset),
      "Cache-Control": "no-store"
    }
  });
}

function normalizeRokuRuntimeAssetName(asset: string) {
  return asset.split("?")[0];
}
