import { join } from "node:path";

export type RokuPackageMetadata = {
  sessionId: string;
  workspacePath: string;
  zipPath: string;
  packageUrl: string;
  fileCount: number;
  byteSize: number;
  manifestTitle: string | null;
  hasSceneGraph: boolean;
  warnings: string[];
  createdAt: string;
};

export function getRokuPackageDirectory(sessionId: string) {
  return join(process.cwd(), "data", "roku-packages", sanitizeSessionPathPart(sessionId));
}

export function getRokuPackagePath(sessionId: string) {
  return join(getRokuPackageDirectory(sessionId), "channel.zip");
}

export function getRokuPackageUrl(sessionId: string) {
  return `/api/roku/package/${encodeURIComponent(sessionId)}`;
}

function sanitizeSessionPathPart(sessionId: string) {
  return sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
}
