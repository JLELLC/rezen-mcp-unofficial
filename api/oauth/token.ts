import { ConfigError } from "../../lib/config.js";
import { bodyFields, cors, origin, sendJson, type Req, type Res } from "../../lib/http.js";
import { issueTokens, pkceOk, readCode, readRefresh, sha256b64url } from "../../lib/oauth.js";

/** Token endpoint: authorization_code (with PKCE) and refresh_token grants, for public clients. */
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
  const base = origin(req);
  const resource = `${base}/mcp`;
  const p = bodyFields(req);
  const invalid = (desc: string) => {
    console.log("token: refused:", desc);
    sendJson(res, 400, { error: "invalid_grant", error_description: desc });
  };

  try {
    if (!p.client_id) return sendJson(res, 400, { error: "invalid_client", error_description: "Missing client_id." });
    const cid = sha256b64url(p.client_id);

    if (p.grant_type === "authorization_code") {
      const code = p.code ? await readCode(p.code, base) : null;
      if (!code) return invalid("The code is invalid or expired.");
      if (code.cid !== cid) return invalid("The code was issued to another client.");
      if (code.ruri !== p.redirect_uri) return invalid("redirect_uri doesn't match.");
      if (!pkceOk(p.code_verifier, code.cc)) return invalid("PKCE check failed.");
      console.log("token: issued from code");
      return sendJson(res, 200, await issueTokens({ cid, scope: code.scope, iss: base, resource }));
    }

    if (p.grant_type === "refresh_token") {
      const rt = p.refresh_token ? await readRefresh(p.refresh_token, base) : null;
      if (!rt || rt.cid !== cid || rt.res !== resource) return invalid("The refresh token is invalid or expired.");
      return sendJson(res, 200, await issueTokens({ cid, scope: rt.scope, iss: base, resource }));
    }

    console.log("token: unsupported grant", p.grant_type);
    sendJson(res, 400, { error: "unsupported_grant_type" });
  } catch (e) {
    sendJson(res, 500, { error: "server_error", error_description: e instanceof ConfigError ? e.message : "Token request failed." });
  }
}
