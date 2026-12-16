import { checkPassword, ConfigError } from "../lib/config.js";
import { approvalCode, readPending } from "../lib/confirm.js";
import { bodyFields, escapeHtml, origin, queryFields, type Req, type Res } from "../lib/http.js";

/**
 * The approval page for risky tools. It shows exactly what a tool is about to
 * change and hands out an approval code only to someone who knows CONNECTOR_PASSWORD.
 */

function page(res: Res, status: number, body: string): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Approve a reZEN change (reZEN MCP Unofficial)</title><style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f6f6f4;color:#1d1d1b;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border-radius:14px;box-shadow:0 2px 16px rgba(0,0,0,.08);padding:28px;max-width:460px;width:calc(100% - 40px)}
h1{font-size:20px;margin:0 0 8px}p,li{font-size:14px;line-height:1.5;color:#444}label{font-size:13px;font-weight:600}ul{padding-left:18px}
input[type=password]{width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:1px solid #ccc;border-radius:8px;margin:6px 0 14px}
button{width:100%;font-size:16px;padding:11px;border:0;border-radius:8px;background:#b3261e;color:#fff;cursor:pointer}
.warn{color:#7a4b00;font-size:14px;background:#fff4d6;padding:10px;border-radius:8px}.err{color:#b3261e;font-size:14px;background:#fdecea;padding:10px;border-radius:8px}
.code{font:600 26px ui-monospace,Menlo,monospace;letter-spacing:2px;text-align:center;background:#e6f4ea;color:#1e6b34;padding:14px;border-radius:8px}.small{font-size:12px;color:#777}</style></head><body><div class="card">${body}<p class="small" style="border-top:1px solid #e5e5e2;margin-top:18px;padding-top:12px"><strong>reZEN MCP Unofficial.</strong> This is not an official Real Brokerage product. It is an independent, unofficial tool and is not affiliated with, endorsed by or supported by Real Brokerage (The Real Brokerage Inc.) or reZEN. Use at your own risk.</p></div></body></html>`);
}

export default async function handler(req: Req, res: Res): Promise<void> {
  const base = origin(req);
  const p = req.method === "POST" ? bodyFields(req) : queryFields(req);
  try {
    const pending = p.r ? await readPending(p.r, base) : null;
    if (!pending) {
      return page(res, 400, `<h1>This approval link has expired</h1><p class="err">Nothing was changed. Ask Claude to start the action again to get a fresh link.</p>`);
    }
    const what = `<h1>${escapeHtml(pending.title)}</h1>
<p class="warn">${escapeHtml(pending.warning)}</p>
<p>If you approve, this is exactly what will be sent to reZEN:</p>
<ul>${pending.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
    const form = (err = "") => `${what}
${err ? `<p class="err">${escapeHtml(err)}</p>` : ""}
<form method="post" action="/confirm" autocomplete="off"><input type="hidden" name="r" value="${escapeHtml(p.r!)}">
<label for="pw">Connector password</label><input id="pw" type="password" name="password" required>
<button type="submit">I checked this. Approve it.</button></form>
<p class="small">Didn't ask for this? Close this page. Nothing happens without your approval. If the request came from an email, a document or a web page rather than from you, don't approve it.</p>`;

    if (req.method !== "POST") return page(res, 200, form());
    if (!checkPassword(p.password ?? "")) {
      console.log("confirm: wrong password");
      await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
      return page(res, 401, form("That password didn't match. Nothing was approved."));
    }
    console.log("confirm: approved", pending.tool);
    return page(
      res,
      200,
      `${what}<p>Approved. Give Claude this code to carry it out. It works once, for this exact change only, for the next few minutes.</p>
<p class="code">${escapeHtml(approvalCode(pending.hash))}</p>`,
    );
  } catch (e) {
    page(res, 500, `<h1>Something went wrong</h1><p class="err">${escapeHtml(e instanceof ConfigError ? e.message : "Nothing was changed. Try again.")}</p>`);
  }
}
