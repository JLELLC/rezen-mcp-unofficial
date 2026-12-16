import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import authorize from "../api/oauth/authorize.js";
import register from "../api/oauth/register.js";
import token from "../api/oauth/token.js";
import confirm from "../api/confirm.js";
import wellKnown from "../api/well-known.js";
import { ConfigError } from "../lib/config.js";
import type { Req, Res } from "../lib/http.js";
import { readAccess } from "../lib/oauth.js";
import { buildServer } from "../lib/tools.js";

/**
 * Cloudflare Workers entry point. Same connector, same code as the Vercel version:
 * the pages and OAuth endpoints in api/ are reused through a small adapter, and
 * /mcp uses the MCP SDK's web-standard transport.
 *
 * Nothing is stored: no database, no KV. Sign-in tokens and approval codes are
 * signed with keys derived from the connector password and the reZEN key.
 */

type Handler = (req: Req, res: Res) => void | Promise<void>;
type Env = Record<string, unknown>;

const ROUTES: [RegExp, Handler, string?][] = [
  [/^\/\.well-known\/oauth-protected-resource(\/.*)?$/, wellKnown, "resource"],
  [/^\/\.well-known\/(oauth-authorization-server(\/.*)?|openid-configuration)$/, wellKnown, "as"],
  [/^\/register$/, register],
  [/^\/authorize$/, authorize],
  [/^\/token$/, token],
  [/^\/confirm$/, confirm],
];

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};
const SAFE: Record<string, string> = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS, ...SAFE, ...headers } });
}

/** Parses a body the way Vercel does: JSON and forms become objects, anything else stays text. */
async function parseBody(request: Request): Promise<unknown> {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const type = request.headers.get("content-type") ?? "";
  const text = await request.text();
  if (!text) return undefined;
  if (type.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  if (type.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

/** Runs one of the Node-style handlers in api/ and turns what it wrote into a Response. */
async function runNodeHandler(handler: Handler, request: Request, url: URL, doc?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  request.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  headers.host = url.host;
  headers["x-forwarded-proto"] = url.protocol.replace(":", "");
  const path = doc ? `${url.pathname}?doc=${doc}` : `${url.pathname}${url.search}`;
  const req = { method: request.method, url: path, headers, body: await parseBody(request) } as unknown as Req;

  const out: { status: number; headers: Headers; body: string | null; sent: boolean } = { status: 200, headers: new Headers(SAFE), body: null, sent: false };
  const res = {
    get statusCode() {
      return out.status;
    },
    set statusCode(code: number) {
      out.status = code;
    },
    get headersSent() {
      return out.sent;
    },
    setHeader(name: string, value: string | number | string[]) {
      out.headers.set(name, Array.isArray(value) ? value.join(", ") : String(value));
      return res;
    },
    end(body?: string) {
      out.body = body ?? null;
      out.sent = true;
      return res;
    },
    on() {
      return res;
    },
  } as unknown as Res;

  await handler(req, res);
  const empty = out.status === 204 || out.status === 304;
  return new Response(empty ? null : out.body, { status: out.status, headers: out.headers });
}

async function mcp(request: Request, base: string): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, ...SAFE } });
  const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`;
  try {
    const auth = request.headers.get("authorization") ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const claims = bearer ? await readAccess(bearer, base, `${base}/mcp`) : null;
    if (!claims) {
      console.log("mcp: 401", bearer ? "bad or expired token" : "no token");
      return json(401, { error: "invalid_token", error_description: "Sign in to this connector first." }, { "WWW-Authenticate": bearer ? `${challenge}, error="invalid_token"` : challenge });
    }
    if (request.method !== "POST") {
      // Stateless server: no server-to-client stream and no sessions to end.
      return json(405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { Allow: "POST" });
    }
    let body: unknown;
    try {
      body = await request.clone().json();
    } catch {
      return json(400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error." }, id: null });
    }
    const first = body as { method?: string; params?: { name?: string } } | undefined;
    if (first && !Array.isArray(first)) console.log("mcp:", first.method ?? "?", first.params?.name ?? "");

    const server = buildServer(base);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody: body });
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries({ ...CORS, ...SAFE })) headers.set(k, v);
    return new Response(response.body, { status: response.status, headers });
  } catch (e) {
    if (e instanceof ConfigError) return json(500, { jsonrpc: "2.0", error: { code: -32000, message: e.message }, id: null });
    console.error("mcp handler error:", (e as Error)?.name);
    return json(500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error." }, id: null });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Settings arrive as Worker variables and secrets. The shared code reads process.env.
    for (const [k, v] of Object.entries(env ?? {})) if (typeof v === "string") process.env[k] = v;

    const url = new URL(request.url);
    const fixed = process.env.PUBLIC_URL?.replace(/\/+$/, "");
    const base = fixed || url.origin;

    if (url.pathname === "/mcp") return mcp(request, base);
    for (const [pattern, handler, doc] of ROUTES) {
      if (pattern.test(url.pathname)) {
        try {
          return await runNodeHandler(handler, request, url, doc);
        } catch (e) {
          console.error("handler error:", (e as Error)?.name);
          return json(500, { error: "server_error" });
        }
      }
    }
    if (url.pathname === "/") {
      return new Response("reZEN MCP Unofficial is running. Add this address with /mcp on the end as a custom connector in your AI app.\n\nThis is not an official Real Brokerage product. It is an independent, unofficial tool and is not affiliated with, endorsed by or supported by Real Brokerage (The Real Brokerage Inc.) or reZEN. Use at your own risk.", { headers: { "Content-Type": "text/plain; charset=utf-8", ...SAFE } });
    }
    return json(404, { error: "not_found" });
  },
};
