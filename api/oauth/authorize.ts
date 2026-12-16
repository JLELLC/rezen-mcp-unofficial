import { checkPassword, ConfigError } from "../../lib/config.js";
import { bodyFields, escapeHtml, origin, queryFields, type Req, type Res } from "../../lib/http.js";
import { issueCode, readClientId, sha256b64url } from "../../lib/oauth.js";

/**
 * The sign-in page. Only someone who knows CONNECTOR_PASSWORD (set by the owner
 * in Vercel) can approve a client, so a leaked connector link alone is useless.
 */

const KEYS = ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "scope", "resource"] as const;

function page(res: Res, status: number, body: string, extraHead = ""): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  // form-action is 'self' only: the form posts back here, and a correct password gets a success page
  // that sends the browser on to the app. (A 302 straight to another site after a form post is blocked by form-action.)
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect reZEN (reZEN MCP Unofficial)</title>${extraHead}<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f6f6f4;color:#1d1d1b;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border-radius:14px;box-shadow:0 2px 16px rgba(0,0,0,.08);padding:28px;max-width:380px;width:calc(100% - 40px)}
h1{font-size:20px;margin:0 0 8px}p{font-size:14px;line-height:1.5;color:#555}label{font-size:13px;font-weight:600}
input[type=password]{width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:1px solid #ccc;border-radius:8px;margin:6px 0 14px}
button{width:100%;font-size:16px;padding:11px;border:0;border-radius:8px;background:#1d1d1b;color:#fff;cursor:pointer}
.err{color:#b3261e;font-size:14px;background:#fdecea;padding:10px;border-radius:8px}.ok{color:#1e6b34;font-size:15px;background:#e6f4ea;padding:12px;border-radius:8px}a.btn{display:block;text-align:center;text-decoration:none;font-size:16px;padding:11px;border-radius:8px;background:#1d1d1b;color:#fff}.small{font-size:12px;color:#777}</style></head><body><div class="card">${body}<p class="small" style="border-top:1px solid #e5e5e2;margin-top:18px;padding-top:12px"><strong>reZEN MCP Unofficial.</strong> This is not an official Real Brokerage product. It is an independent, unofficial tool and is not affiliated with, endorsed by or supported by Real Brokerage (The Real Brokerage Inc.) or reZEN. Use at your own risk.</p></div></body></html>`);
}

function errorPage(res: Res, msg: string): void {
  console.log("authorize: error page:", msg);
  page(res, 400, `<h1>Can't connect</h1><p class="err">${escapeHtml(msg)}</p>`);
}

export default async function handler(req: Req, res: Res): Promise<void> {
  const base = origin(req);
  const p = req.method === "POST" ? bodyFields(req) : queryFields(req);

  try {
    if (!p.client_id) return errorPage(res, "Missing client_id.");
    const client = await readClientId(p.client_id, base);
    if (!client) return errorPage(res, "This app isn't registered with this connector. Remove the connector and add it again.");
    if (!p.redirect_uri || !client.ruris.includes(p.redirect_uri)) return errorPage(res, "The redirect address doesn't match this app's registration.");
    if (p.response_type !== "code") return errorPage(res, "Only response_type=code is supported.");
    if (!p.code_challenge || p.code_challenge_method !== "S256") return errorPage(res, "PKCE with S256 is required.");
    if (p.resource && p.resource.replace(/\/+$/, "") !== `${base}/mcp`) return errorPage(res, "This sign-in is for a different server.");

    const appName = client.name || "An app";
    const redirectHost = new URL(p.redirect_uri).host;
    const hidden = KEYS.filter((k) => p[k]).map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(p[k]!)}">`).join("");
    const form = (err = "") =>
      `<h1>Connect reZEN</h1>
<p><strong>${escapeHtml(appName)}</strong> wants read-only access to your reZEN deals, checklists and network through this connector. You'll be sent back to <strong>${escapeHtml(redirectHost)}</strong>.</p>
${err ? `<p class="err">${escapeHtml(err)}</p>` : ""}
<form method="post" action="/authorize" autocomplete="off">${hidden}
<label for="pw">Connector password</label><input id="pw" type="password" name="password" required autofocus>
<button type="submit">Allow</button></form>
<p class="small">This is the CONNECTOR_PASSWORD you set in Vercel, not your reZEN password.</p>`;

    if (req.method !== "POST") return page(res, 200, form());

    if (!checkPassword(p.password ?? "")) {
      console.log("authorize: wrong password");
      await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
      return page(res, 401, form("That password didn't match. Check it against CONNECTOR_PASSWORD in Vercel and try again."));
    }

    const code = await issueCode(
      { cid: sha256b64url(p.client_id), ruri: p.redirect_uri, cc: p.code_challenge, scope: p.scope, res: `${base}/mcp` },
      base,
    );
    const back = new URL(p.redirect_uri);
    back.searchParams.set("code", code);
    if (p.state) back.searchParams.set("state", p.state);
    back.searchParams.set("iss", base);
    console.log("authorize: password ok, sending code back to", redirectHost);
    const href = escapeHtml(back.toString());
    return page(
      res,
      200,
      `<h1>Connected</h1>
<p class="ok">Password accepted. ${escapeHtml(appName)} can now read your reZEN account.</p>
<p>Taking you back to <strong>${escapeHtml(redirectHost)}</strong>. If nothing happens in a few seconds, press the button.</p>
<a class="btn" href="${href}">Continue</a>`,
      `<meta http-equiv="refresh" content="1;url=${href}">`,
    );
  } catch (e) {
    errorPage(res, e instanceof ConfigError ? e.message : "Something went wrong. Try again.");
  }
}
