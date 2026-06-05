import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const excludedDirectoryNames = new Set([
  ".git",
  ".svn",
  ".idea",
  ".vscode",
  ".next",
  "node_modules",
  "data",
  "dist",
  "build",
  "coverage",
  "tmp",
  "temp"
]);

export type RokuWorkspaceFileEntry = {
  absolutePath: string;
  relativePath: string;
  name: string;
};

export async function listRokuWorkspaceFiles(workspacePath: string): Promise<RokuWorkspaceFileEntry[]> {
  const collected: RokuWorkspaceFileEntry[] = [];

  async function visit(directoryPath: string) {
    const entries = await readdir(directoryPath, { withFileTypes: true });

    for (const entry of entries) {
      const absolutePath = join(directoryPath, entry.name);
      const relativePath = normalizeRokuWorkspacePath(relative(workspacePath, absolutePath));

      if (entry.isDirectory()) {
        if (shouldSkipRokuWorkspaceDirectory(entry.name, relativePath)) {
          continue;
        }

        await visit(absolutePath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      collected.push({
        absolutePath,
        relativePath,
        name: entry.name
      });
    }
  }

  await visit(workspacePath);
  return collected.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

export function shouldSkipRokuWorkspaceDirectory(name: string, relativePath: string) {
  return excludedDirectoryNames.has(name) || relativePath.startsWith("data/");
}

export function normalizeRokuWorkspacePath(path: string) {
  return sep === "/" ? path : path.split(sep).join("/");
}
