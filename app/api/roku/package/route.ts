import { errorResponse, getErrorMessage, jsonResponse, parseJsonRequest } from "@/lib/api/http";
import { packageRokuChannel } from "@/lib/roku/package-channel";
import { z } from "zod";

export const runtime = "nodejs";

const packageRequestSchema = z.object({
  sessionId: z.string().min(1)
});

export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, packageRequestSchema, {
    invalidMessage: "Invalid Roku package request."
  });

  if ("response" in parsed) {
    return parsed.response;
  }

  try {
    const packageMetadata = await packageRokuChannel(parsed.data.sessionId);
    return jsonResponse({
      package: packageMetadata
    });
  } catch (error) {
    return errorResponse(getErrorMessage(error, "Failed to package Roku channel."));
  }
}
