import { cors, origin, sendJson, queryFields, type Req, type Res } from "../lib/http.js";

/** OAuth discovery documents: protected resource (RFC 9728) and authorization server (RFC 8414). */
export default function handler(req: Req, res: Res): void {
  cors(res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  const base = origin(req);
  const which = queryFields(req).doc;
  if (which === "resource") {
    sendJson(res, 200, {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      resource_name: "reZEN MCP Unofficial (not an official Real Brokerage product)",
    });
    return;
  }
  sendJson(res, 200, {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["rezen.read"],
  });
}
