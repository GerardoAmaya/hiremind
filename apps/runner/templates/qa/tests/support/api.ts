/**
 * Minimal HTTP client for black-box tests against the running service.
 * The base URL comes from CHALLENGE_BASE_URL (see vitest.config.ts).
 */

export interface ApiResponse {
  status: number;
  headers: Headers;
  /**
   * Parsed JSON body (the raw text if it is not JSON, null when empty). Typed `any` on purpose:
   * responses are arbitrary JSON and tests assert on their shape with `expect`.
   */
  body: any;
}

export function baseUrl(): string {
  const url = process.env.CHALLENGE_BASE_URL;
  if (!url) throw new Error('CHALLENGE_BASE_URL is not set');
  return url.replace(/\/$/, '');
}

export async function api(method: string, path: string, body?: unknown): Promise<ApiResponse> {
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: res.status, headers: res.headers, body: parsed };
}
