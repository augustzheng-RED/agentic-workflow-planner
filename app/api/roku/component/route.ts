import { errorResponse, getErrorMessage, jsonResponse, parseJsonRequest } from "@/lib/api/http";
import { resolveRokuComponent } from "@/lib/roku/resolve-component";
import { z } from "zod";

export const runtime = "nodejs";

const componentRequestSchema = z.object({
  sessionId: z.string().min(1),
  name: z.string().min(1)
});

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, componentRequestSchema, {
    invalidMessage: "Invalid Roku component request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  try {
    const component = await resolveRokuComponent(parsed.data.sessionId, parsed.data.name);
    return jsonResponse({
      component
    });
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Failed to resolve Roku component."));
  }
}
