import { getSessionWorkspacePath } from "@/lib/db";
import {
  getRokuPackageDirectory,
  getRokuPackagePath,
  getRokuPackageUrl,
  type RokuPackageMetadata
} from "@/lib/roku/session-state";
import { listRokuWorkspaceFiles } from "@/lib/roku/workspace-files";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

type ZipEntry = {
  path: string;
  data: Buffer;
  crc32: number;
};

const excludedFileNames = new Set([".DS_Store", "Thumbs.db", "README.md"]);

export async function packageRokuChannel(sessionId: string): Promise<RokuPackageMetadata> {
  const workspacePath = resolve(getSessionWorkspacePath(sessionId));
  const workspaceStats = await stat(workspacePath);

  if (!workspaceStats.isDirectory()) {
    throw new Error("Selected workspace is not a directory.");
  }

  const warnings: string[] = [];
  const manifestPath = join(workspacePath, "manifest");
  const manifest = await readOptionalTextFile(manifestPath);

  if (!manifest) {
    throw new Error("This does not look like a Roku channel workspace: missing manifest.");
  }

  const hasSource = await directoryExists(join(workspacePath, "source"));
  const hasComponents = await directoryExists(join(workspacePath, "components"));

  if (!hasSource && !hasComponents) {
    throw new Error("This does not look like a Roku channel workspace: missing source/ or components/.");
  }

  if (!hasSource) {
    warnings.push("No source/ directory was found.");
  }

  if (!hasComponents) {
    warnings.push("No components/ directory was found. SceneGraph preview may not apply.");
  }

  const files = await collectChannelFiles(workspacePath);

  if (!files.some((file) => file.path === "manifest")) {
    throw new Error("Package input did not include manifest.");
  }

  const zipEntries = files.map((file) => ({
    path: file.path,
    data: file.data,
    crc32: crc32(file.data)
  }));
  const zipBuffer = createStoreZip(zipEntries);
  const packageDirectory = getRokuPackageDirectory(sessionId);
  const zipPath = getRokuPackagePath(sessionId);

  await mkdir(packageDirectory, { recursive: true });
  await writeFile(zipPath, zipBuffer);

  return {
    sessionId,
    workspacePath,
    zipPath,
    packageUrl: getRokuPackageUrl(sessionId),
    fileCount: files.length,
    byteSize: zipBuffer.byteLength,
    manifestTitle: readManifestTitle(manifest),
    hasSceneGraph: hasComponents,
    warnings,
    createdAt: new Date().toISOString()
  };
}

async function collectChannelFiles(workspacePath: string) {
  const workspaceFiles = await listRokuWorkspaceFiles(workspacePath);
  const collected = await Promise.all(
    workspaceFiles
      .filter((file) => !shouldSkipFile(file.name, file.relativePath))
      .map(async (file) => ({
        path: file.relativePath,
        data: await readFile(file.absolutePath)
      }))
  );

  return collected.sort((left, right) => left.path.localeCompare(right.path));
}

function shouldSkipFile(name: string, relativePath: string) {
  if (excludedFileNames.has(name)) {
    return true;
  }

  if (name.endsWith(".py") || name.endsWith(".md")) {
    return true;
  }

  if (relativePath.endsWith(".zip") || relativePath.endsWith(".bpk")) {
    return true;
  }

  return name.endsWith("~") || name.endsWith(".tmp") || name.endsWith(".log");
}
async function directoryExists(path: string) {
  try {
    const result = await stat(path);
    return result.isDirectory();
  } catch {
    return false;
  }
}

async function readOptionalTextFile(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

function readManifestTitle(manifest: string) {
  const titleLine = manifest
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^title\s*=/.test(line) || /^subtitle\s*=/.test(line));

  return titleLine ? titleLine.split("=").slice(1).join("=").trim() : null;
}

function createStoreZip(entries: ZipEntry[]) {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const fileName = Buffer.from(entry.path, "utf8");
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entry.crc32 >>> 0, 14);
    localHeader.writeUInt32LE(entry.data.byteLength, 18);
    localHeader.writeUInt32LE(entry.data.byteLength, 22);
    localHeader.writeUInt16LE(fileName.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, fileName, entry.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(entry.crc32 >>> 0, 16);
    centralHeader.writeUInt32LE(entry.data.byteLength, 20);
    centralHeader.writeUInt32LE(entry.data.byteLength, 24);
    centralHeader.writeUInt16LE(fileName.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, fileName);

    offset += localHeader.byteLength + fileName.byteLength + entry.data.byteLength;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectory.byteLength, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}

const crcTable = new Uint32Array(256).map((_, index) => {
  let value = index;

  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }

  return value >>> 0;
});

function crc32(buffer: Buffer) {
  let value = 0xffffffff;

  for (const byte of buffer) {
    value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  }

  return (value ^ 0xffffffff) >>> 0;
}
