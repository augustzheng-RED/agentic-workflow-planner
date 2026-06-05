import { errorResponse, getErrorMessage, jsonResponse } from "@/lib/api/http";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

export const runtime = "nodejs";

const homeDirectory = homedir();
const defaultDirectory = join(homeDirectory, "Documents");

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requestedPath = url.searchParams.get("path");
  const targetPath = resolve(requestedPath && requestedPath.length > 0 ? requestedPath : defaultDirectory);

  if (!isInsideHome(targetPath)) {
    return errorResponse("Directory browser is limited to the home folder.");
  }

  try {
    const targetStat = await stat(targetPath);

    if (!targetStat.isDirectory()) {
      return errorResponse("Path is not a directory.");
    }

    const entries = await readdir(targetPath, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => {
        const path = join(targetPath, entry.name);

        return {
          name: entry.name,
          path
        };
      })
      .sort((left, right) => left.name.localeCompare(right.name));

    return jsonResponse({
      currentPath: targetPath,
      currentName: basename(targetPath) || targetPath,
      parentPath: getParentPath(targetPath),
      directories
    });
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Unable to browse directory."), 404);
  }
}

function isInsideHome(path: string) {
  const relativePath = relative(homeDirectory, path);
  return relativePath === "" || (!relativePath.startsWith("..") && !relativePath.startsWith("/"));
}

function getParentPath(path: string) {
  if (path === homeDirectory) {
    return null;
  }

  const parentPath = resolve(path, "..");
  return isInsideHome(parentPath) ? parentPath : null;
}
