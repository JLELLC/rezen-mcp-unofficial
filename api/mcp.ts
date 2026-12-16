import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ConfigError } from "../lib/config.js";
import { cors, origin, sendJson, type Req, type Res } from "../lib/http.js";
import { readAccess } from "../lib/oauth.js";
import { buildServer } from "../lib/tools.js";

export const config = { maxDuration: 60 };

export default async function handler(req: Req, res: Res): Promise<void> {
  cors(res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const base = origin(req);
  const resource = `${base}/mcp`;
  const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`;

  try {
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const claims = token ? await readAccess(token, base, resource) : null;
    if (!claims) {
      console.log("mcp: 401", token ? "bad or expired token" : "no token");
      sendJson(
        res,
        401,
        { error: "invalid_token", error_description: "Sign in to this connector first." },
        { "WWW-Authenticate": token ? `${challenge}, error="invalid_token"` : challenge },
      );
      return;
    }

    if (req.method !== "POST") {
      // Stateless server: no server-to-client stream and no sessions to end.
      sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { Allow: "POST" });
      return;
    }

    const body = req.body as { method?: string; params?: { name?: string } } | undefined;
    if (body && !Array.isArray(body)) {
      console.log("mcp:", body.method ?? "?", body.params?.name ?? "");
    }
    const server = buildServer(base);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (res.headersSent) return;
    if (e instanceof ConfigError) {
      sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32000, message: e.message }, id: null });
      return;
    }
    console.error("mcp handler error:", (e as Error)?.name);
    sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error." }, id: null });
  }
}
