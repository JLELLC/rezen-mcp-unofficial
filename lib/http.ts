import type { IncomingMessage, ServerResponse } from "node:http";

export type Req = IncomingMessage & { body?: unknown; query?: Record<string, string | string[] | undefined> };
export type Res = ServerResponse;

/** The public origin of this deployment, e.g. https://rezen-mcp.vercel.app */
export function origin(req: Req): string {
  const fixed = process.env.PUBLIC_URL?.replace(/\/+$/, "");
  if (fixed) return fixed;
  const host = (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() || req.headers.host || "localhost";
  const local = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || (local ? "http" : "https");
  return `${proto}://${host}`;
}

export function sendJson(res: Res, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

export function cors(res: Res): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  );
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
}

/** Read form or JSON fields from a parsed body (Vercel parses both) or a raw string. */
export function bodyFields(req: Req): Record<string, string> {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "string") {
    try {
      return Object.fromEntries(new URLSearchParams(b));
    } catch {
      return {};
    }
  }
  if (typeof b === "object") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(b as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
      else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
    }
    return out;
  }
  return {};
}

export function queryFields(req: Req): Record<string, string> {
  const url = new URL(req.url ?? "/", "http://x");
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams) out[k] = v;
  return out;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
