import { type RouteContext } from "@/lib/api/http";
import { createRokuRuntimeAssetResponse } from "@/lib/api/roku";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<{ asset: string }>) {
  const { asset: rawAsset } = await context.params;
  return createRokuRuntimeAssetResponse(rawAsset);
}
