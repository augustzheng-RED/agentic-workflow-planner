import { getSessionWorkspacePath } from "@/lib/db";
import { listRokuWorkspaceFiles, normalizeRokuWorkspacePath } from "@/lib/roku/workspace-files";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

export type RokuComponentResolution = {
  workspacePath: string;
  query: string;
  componentName: string | null;
  xmlPath: string | null;
  brsPath: string | null;
  scriptUris: string[];
  referencedBy: string[];
  warnings: string[];
};

type CandidateXmlFile = {
  absolutePath: string;
  relativePath: string;
  baseName: string;
  componentName: string | null;
  scriptUris: string[];
  contents: string;
};

export async function resolveRokuComponent(
  sessionId: string,
  name: string
): Promise<RokuComponentResolution> {
  const workspacePath = resolve(getSessionWorkspacePath(sessionId));
  const workspaceStats = await stat(workspacePath);

  if (!workspaceStats.isDirectory()) {
    throw new Error("Selected workspace is not a directory.");
  }

  const xmlFiles = await collectWorkspaceFiles(workspacePath, ".xml");

  if (xmlFiles.length === 0) {
    throw new Error("No Roku XML component files were found in the selected workspace.");
  }

  const query = normalizeComponentQuery(name);
  const bestMatch = pickBestXmlCandidate(xmlFiles, query);

  if (!bestMatch) {
    throw new Error(`No Roku component matched "${name}".`);
  }

  const warnings: string[] = [];
  const equallyStrongMatches = xmlFiles.filter(
    (candidate) => scoreXmlCandidate(candidate, query) === scoreXmlCandidate(bestMatch, query)
  );

  if (equallyStrongMatches.length > 1) {
    warnings.push(
      `Multiple XML candidates matched "${name}": ${equallyStrongMatches
        .slice(0, 4)
        .map((candidate) => candidate.relativePath)
        .join(", ")}.`
    );
  }

  const brsFiles = await collectWorkspaceFiles(workspacePath, ".brs", { includeContents: false });
  const brsPath = await resolvePairedBrightScript(workspacePath, bestMatch, brsFiles);

  if (!brsPath) {
    warnings.push("No paired BrightScript file was resolved for this component.");
  }

  const referencedBy = findReferencingXmlFiles(xmlFiles, bestMatch);

  return {
    workspacePath,
    query: name,
    componentName: bestMatch.componentName ?? stripKnownExtension(bestMatch.baseName),
    xmlPath: bestMatch.relativePath,
    brsPath,
    scriptUris: bestMatch.scriptUris,
    referencedBy,
    warnings
  };
}

async function collectWorkspaceFiles(
  workspacePath: string,
  extension: ".xml" | ".brs",
  options: { includeContents?: boolean } = {}
) {
  const workspaceFiles = await listRokuWorkspaceFiles(workspacePath);
  const matchingFiles = workspaceFiles.filter((file) => extname(file.name).toLowerCase() === extension);

  const collected = await Promise.all(
    matchingFiles.map(async (file) => {
      const contents = options.includeContents === false ? "" : await readFile(file.absolutePath, "utf8");
      return {
        absolutePath: file.absolutePath,
        relativePath: file.relativePath,
        baseName: basename(file.name, extension),
        componentName: extension === ".xml" ? readComponentName(contents) : null,
        scriptUris: extension === ".xml" ? readScriptUris(contents) : [],
        contents
      };
    })
  );

  return collected.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

function normalizeComponentQuery(name: string) {
  return stripKnownExtension(basename(name.trim())).toLowerCase();
}

function stripKnownExtension(name: string) {
  return name.replace(/\.(xml|brs)$/i, "");
}

function pickBestXmlCandidate(xmlFiles: CandidateXmlFile[], query: string) {
  let bestCandidate: CandidateXmlFile | null = null;
  let bestScore = -1;

  for (const candidate of xmlFiles) {
    const score = scoreXmlCandidate(candidate, query);

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  return bestScore > 0 ? bestCandidate : null;
}

function scoreXmlCandidate(candidate: CandidateXmlFile, query: string) {
  const candidateBase = candidate.baseName.toLowerCase();
  const candidateComponent = candidate.componentName?.toLowerCase() ?? "";
  const fileName = basename(candidate.relativePath).toLowerCase();

  if (fileName === `${query}.xml`) {
    return 120;
  }

  if (candidateBase === query) {
    return 110;
  }

  if (candidateComponent === query) {
    return 100;
  }

  if (fileName.includes(query) || candidateBase.includes(query) || candidateComponent.includes(query)) {
    return 70;
  }

  return 0;
}

async function resolvePairedBrightScript(
  workspacePath: string,
  xmlFile: CandidateXmlFile,
  brsFiles: Array<{ absolutePath: string; relativePath: string; baseName: string }>
) {
  for (const scriptUri of xmlFile.scriptUris) {
    const pkgPath = scriptUri.replace(/^pkg:\//i, "");
    const resolvedRelativePath = normalizeRokuWorkspacePath(pkgPath);
    const matchedFile = brsFiles.find((file) => file.relativePath === resolvedRelativePath);

    if (matchedFile) {
      return matchedFile.relativePath;
    }

    const absoluteScriptPath = resolve(workspacePath, pkgPath);

    try {
      const fileStats = await stat(absoluteScriptPath);
      if (fileStats.isFile()) {
        return normalizeRokuWorkspacePath(relative(workspacePath, absoluteScriptPath));
      }
    } catch {
      continue;
    }
  }

  const sameDirectoryPath = normalizeRokuWorkspacePath(
    join(dirname(xmlFile.relativePath), `${xmlFile.baseName}.brs`)
  );
  const exactDirectoryMatch = brsFiles.find((file) => file.relativePath === sameDirectoryPath);

  if (exactDirectoryMatch) {
    return exactDirectoryMatch.relativePath;
  }

  const exactBaseNameMatch = brsFiles.find((file) => file.baseName.toLowerCase() === xmlFile.baseName.toLowerCase());
  return exactBaseNameMatch?.relativePath ?? null;
}

function findReferencingXmlFiles(xmlFiles: CandidateXmlFile[], target: CandidateXmlFile) {
  const references = new Set<string>();
  const targetBaseName = target.baseName;
  const targetComponentName = target.componentName;
  const searchPatterns = [
    targetComponentName ? new RegExp(`\\b${escapeRegExp(targetComponentName)}\\b`, "i") : null,
    new RegExp(`\\b${escapeRegExp(targetBaseName)}\\b`, "i")
  ].filter((pattern): pattern is RegExp => Boolean(pattern));

  for (const xmlFile of xmlFiles) {
    if (xmlFile.relativePath === target.relativePath || xmlFile.contents.length === 0) {
      continue;
    }

    if (searchPatterns.some((pattern) => pattern.test(xmlFile.contents))) {
      references.add(xmlFile.relativePath);
    }
  }

  return [...references].sort((left, right) => left.localeCompare(right));
}

function readComponentName(xml: string) {
  const match = xml.match(/<component[^>]*\bname=["']([^"']+)["']/i);
  return match?.[1] ?? null;
}

function readScriptUris(xml: string) {
  return [...xml.matchAll(/<script[^>]*\buri=["']([^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((uri) => /^pkg:\/.+\.brs$/i.test(uri));
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
