import { ConfigError, isAllowedRedirectUri } from "../../lib/config.js";
import { cors, origin, sendJson, type Req, type Res } from "../../lib/http.js";
import { issueClientId } from "../../lib/oauth.js";

/** Dynamic client registration (RFC 7591). The client id is a signed record, so nothing is stored. */
export default async function handler(req: Req, res: Res): Promise<void> {
  cors(res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "invalid_request", error_description: "Use POST." });
    return;
  }
  const body = (typeof req.body === "object" && req.body ? req.body : {}) as Record<string, unknown>;
  const ruris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!ruris.length || ruris.length > 10) {
    sendJson(res, 400, { error: "invalid_redirect_uri", error_description: "Give one to ten redirect_uris." });
    return;
  }
  const bad = ruris.find((u) => !isAllowedRedirectUri(u));
  if (bad) {
    console.log("register: refused redirect host", (() => { try { return new URL(bad).host; } catch { return "invalid"; } })());
    sendJson(res, 400, {
      error: "invalid_redirect_uri",
      error_description: "This connector only signs in to Claude (or hosts listed in ALLOWED_REDIRECT_HOSTS).",
    });
    return;
  }
  const name = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : undefined;
  try {
    console.log("register: ok for", name ?? "unnamed client");
    const client_id = await issueClientId({ ruris, name }, origin(req));
    sendJson(res, 201, {
      client_id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: ruris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  } catch (e) {
    sendJson(res, 500, { error: "server_error", error_description: e instanceof ConfigError ? e.message : "Registration failed." });
  }
}
