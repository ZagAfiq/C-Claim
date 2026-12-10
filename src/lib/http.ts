import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
export class AppError extends Error { constructor(public status: number, public code: string, message: string, public fieldErrors: Record<string, string> = {}) { super(message); } }
export function assert(condition: unknown, status: number, code: string, message: string): asserts condition { if (!condition) throw new AppError(status, code, message); }
export function errorResponse(error: unknown, requestId = randomUUID()) {
  if (error instanceof ZodError) return Response.json({ code: "INVALID_INPUT", message: "Check the highlighted fields", fieldErrors: Object.fromEntries(error.issues.map(i => [i.path.join("."), i.message])), requestId }, { status: 400 });
  if (error instanceof AppError) return Response.json({ code: error.code, message: error.message, fieldErrors: error.fieldErrors, requestId }, { status: error.status });
  if (error && typeof error === "object" && "code" in error && error.code === 11000) return Response.json({ code: "CONFLICT", message: "A record with this key already exists. Refresh and retry.", fieldErrors: {}, requestId }, { status: 409 });
  console.error(JSON.stringify({ requestId, event: "request_failed", errorType: error instanceof Error ? error.name : "Unknown" }));
  return Response.json({ code: "SERVICE_UNAVAILABLE", message: "The operation could not be completed. Check the database connection and server logs.", fieldErrors: {}, requestId }, { status: 503 });
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  assert(origin === new URL(request.url).origin, 403, "CSRF", "A same-origin request is required");
}
export async function readJson(request: Request) {
  const reader = request.body?.getReader(); assert(reader, 400, "INVALID_JSON", "A JSON body is required");
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new AppError(413, "BODY_LIMIT", "JSON body exceeds 2 MB"); } chunks.push(value); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new AppError(400, "INVALID_JSON", "Malformed JSON body"); }
}
