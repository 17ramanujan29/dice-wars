export class HttpError extends Error {
  readonly publicMessage: string;

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(`DO_HTTP_ERROR:${status}:${message}`);
    this.name = "HttpError";
    this.publicMessage = message;
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function corsHeaders(origin: string | null, env: { FRONTEND_ORIGINS?: string }): Headers {
  const headers = new Headers({ vary: "Origin" });
  if (origin && isAllowedOrigin(origin, env.FRONTEND_ORIGINS)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    headers.set("access-control-allow-headers", "content-type, authorization");
    headers.set("access-control-max-age", "86400");
  }
  return headers;
}

export function isAllowedOrigin(origin: string, configuredOrigins = ""): boolean {
  try {
    const url = new URL(origin);
    return (
      url.origin === "https://17ramanujan29.github.io" ||
      (url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")) ||
      (url.protocol === "https:" &&
        (url.hostname.endsWith(".pages.dev") ||
          url.hostname.endsWith(".workers.dev"))) ||
      configuredOrigins
        .split(",")
        .map((allowedOrigin) => allowedOrigin.trim())
        .some((allowedOrigin) => allowedOrigin === url.origin)
    );
  } catch {
    return false;
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 16_384) {
    throw new HttpError("リクエストが大きすぎます。", 413);
  }
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new HttpError("JSON形式のリクエストが必要です。", 400);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("リクエスト形式が正しくありません。", 400);
  }
  return value as Record<string, unknown>;
}
