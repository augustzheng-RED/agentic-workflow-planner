import type { ZodSchema } from "zod";

export const nodejsRuntime = "nodejs";

export type RouteContext<TParams extends Record<string, string>> = {
  params: Promise<TParams>;
};

type ParseJsonRequestOptions = {
  invalidMessage: string;
  invalidStatus?: number;
  fallbackBody?: unknown;
  transform?: (body: unknown) => unknown;
};

type ParseJsonRequestResult<T> = { data: T } | { response: Response };

export function jsonResponse(payload: unknown, init?: ResponseInit) {
  return Response.json(payload, init);
}

export function errorResponse(message: string, status = 400) {
  return jsonResponse({ error: message }, { status });
}

export function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export async function parseJsonRequest<T>(
  request: Request,
  schema: ZodSchema<T>,
  options: ParseJsonRequestOptions
): Promise<ParseJsonRequestResult<T>> {
  const body = await request.json().catch(() => options.fallbackBody ?? {});
  const normalizedBody = options.transform ? options.transform(body) : body;
  const parsed = schema.safeParse(normalizedBody);

  if (!parsed.success) {
    return {
      response: errorResponse(options.invalidMessage, options.invalidStatus ?? 400)
    };
  }

  return {
    data: parsed.data
  };
}

export function parseJsonString<T>(value: string | null | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
