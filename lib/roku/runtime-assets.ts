import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type RokuRuntimeAsset = "brs.api.js" | "brs.worker.js" | "brs-sg.js" | "common.zip";

const runtimeAssets: Record<RokuRuntimeAsset, { path: string; contentType: string }> = {
  "brs.api.js": {
    path: join(process.cwd(), "node_modules", "brs-engine", "lib", "brs.api.js"),
    contentType: "application/javascript"
  },
  "brs.worker.js": {
    path: join(process.cwd(), "node_modules", "brs-engine", "lib", "brs.worker.js"),
    contentType: "application/javascript"
  },
  "brs-sg.js": {
    path: join(process.cwd(), "node_modules", "brs-scenegraph", "lib", "brs-sg.js"),
    contentType: "application/javascript"
  },
  "common.zip": {
    path: join(process.cwd(), "node_modules", "brs-scenegraph", "assets", "common.zip"),
    contentType: "application/zip"
  }
};

export function isRokuRuntimeAsset(asset: string): asset is RokuRuntimeAsset {
  return asset in runtimeAssets;
}

export function getRokuRuntimeAssetContentType(asset: RokuRuntimeAsset) {
  return runtimeAssets[asset].contentType;
}

export async function readRokuRuntimeAsset(asset: RokuRuntimeAsset) {
  const runtimeAsset = runtimeAssets[asset];
  const file = await readFile(runtimeAsset.path);

  if (asset !== "brs.api.js") {
    return file;
  }

  const browserScript = file
    .toString("utf8")
    .replaceAll(/([a-zA-Z0-9_$]+)\.canPlayType\(/g, "($1&&$1.canPlayType?$1.canPlayType.bind($1):(()=>''))(");
  const wrappedScript = [
    "(function(){",
    "var module=undefined;var exports=undefined;var define=undefined;var self=window;",
    browserScript,
    "}).call(window);"
  ].join("\n");

  return Buffer.from(wrappedScript, "utf8");
}
