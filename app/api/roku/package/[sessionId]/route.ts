import { type RouteContext } from "@/lib/api/http";
import { createRokuPackageDownloadResponse } from "@/lib/api/roku";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<{ sessionId: string }>) {
  const { sessionId } = await context.params;
  return createRokuPackageDownloadResponse(sessionId);
}
