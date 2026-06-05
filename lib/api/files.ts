import { stat } from "node:fs/promises";

export async function isDirectoryPath(path: string) {
  const fileStat = await stat(path).catch(() => null);
  return Boolean(fileStat?.isDirectory());
}
