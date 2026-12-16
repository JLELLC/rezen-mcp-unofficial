import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";

/**
 * The Cloudflare Workers entry point, end to end: sign-in, tools, and the approval
 * page for the risky tool. By default it calls the Worker's fetch handler directly.
 * Set WORKER_URL (for example http://127.0.0.1:8787 from `npx wrangler dev`) to run
 * the same checks against the real Workers runtime.
 */
const LIVE = process.env.WORKER_URL?.replace(/\/+$/, "");
const PASSWORD = "correct horse battery";
const env = { REZEN_API_KEY: "test-rezen-key-not-real", CONNECTOR_PASSWORD: PASSWORD, NOT_A_STRING: { kv: true } };
const base = LIVE ?? "https://rezen-mcp.example.workers.dev";
const TX = "99999999-0000-0000-0000-000000000001";
const P1 = "99999999-0000-0000-0000-000000000002";

const realFetch = globalThis.fetch;
const rezen: { method: string; path: string; key: string | null; body: any }[] = [];
if (!LIVE) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (!url.hostname.endsWith(".therealbrokerage.com")) return realFetch(input, init);
    rezen.push({ method: init?.method ?? "GET", path: url.pathname, key: new Headers(init?.headers).get("X-API-KEY"), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.pathname.endsWith("/users/me")) return json({ id: "11111111-2222-3333-4444-555555555555", firstName: "Test" });
    return json({ ok: true });
  }) as typeof fetch;
}

const worker = LIVE ? null : (await import("../worker/index.js")).default;
const send = (path: string, init?: RequestInit): Promise<Response> => (LIVE ? realFetch(`${base}${path}`, { ...init, redirect: "manual" }) : worker!.fetch(new Request(`${base}${path}`, init), env));
const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

async function signIn() {
  const reg = await send("/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude" }) });
  assert.equal(reg.status, 201);
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const params = { client_id, redirect_uri: REDIRECT, response_type: "code", state: "xyz", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: `${base}/mcp` };
  const page = await send(`/authorize?${new URLSearchParams(params)}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Connector password/);
  assert.equal((await send("/authorize", form({ ...params, password: "wrong password here" }))).status, 401);
  const ok = await send("/authorize", form({ ...params, password: PASSWORD }));
  assert.equal(ok.status, 200);
  const href = (await ok.text()).match(/<a class="btn" href="([^"]+)"/)![1].replace(/&amp;/g, "&");
  const code = new URL(href).searchParams.get("code")!;
  const tok = await send("/token", form({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier }));
  assert.equal(tok.status, 200);
  return ((await tok.json()) as { access_token: string }).access_token;
}

test("Worker: discovery, sign-in, tools and the approval page", async () => {
  const as = (await (await send("/.well-known/oauth-authorization-server")).json()) as any;
  assert.equal(as.issuer, base);
  assert.equal(as.token_endpoint, `${base}/token`);
  const pr = (await (await send("/.well-known/oauth-protected-resource/mcp")).json()) as any;
  assert.equal(pr.resource, `${base}/mcp`);

  const anon = await send("/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(anon.status, 401);
  assert.match(anon.headers.get("www-authenticate") ?? "", /resource_metadata=/);
  assert.equal((await send("/mcp", { method: "OPTIONS" })).status, 204);
  assert.equal((await send("/nothing-here")).status, 404);
  assert.equal((await send("/")).status, 200);

  const access = await signIn();
  const call = async (body: unknown) => {
    const r = await send("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${access}` }, body: JSON.stringify(body) });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    return (await r.json()) as any;
  };
  assert.equal((await send("/mcp", { headers: { Authorization: `Bearer ${access}` } })).status, 405);

  const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(init.result.serverInfo.name, "rezen");
  const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names: string[] = list.result.tools.map((t: any) => t.name);
  assert.equal(names.length, 69);
  assert.ok(names.includes("create_listing") && names.includes("set_transaction_payouts"));

  // The risky tool: preview first, a code only for the right password, then it runs.
  const args = { transaction_id: TX, payments: [{ participant_id: P1, percent: 100 }] };
  const first = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "set_transaction_payouts", arguments: args } });
  const preview = JSON.parse(first.result.content[0].text);
  assert.equal(preview.status, "needs_owner_approval");
  const link = new URL(preview.approval_link);
  assert.equal(link.origin, base);
  const r = link.searchParams.get("r")!;

  const shown = await send(`/confirm?r=${r}`);
  assert.equal(shown.status, 200);
  assert.match(shown.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.match(await shown.text(), /100% of the commission/);
  const denied = await send("/confirm", form({ r, password: "nope" }));
  assert.equal(denied.status, 401);
  assert.doesNotMatch(await denied.text(), /class="code"/);
  const approved = await send("/confirm", form({ r, password: PASSWORD }));
  assert.equal(approved.status, 200);
  const code = (await approved.text()).match(/class="code">([A-Z0-9-]+)</)![1];
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal((await send("/confirm?r=garbage")).status, 400);

  const wrong = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "set_transaction_payouts", arguments: { ...args, approval_code: "AAAAA-BBBBB" } } });
  assert.equal(wrong.result.isError, true);

  if (!LIVE) {
    assert.equal(rezen.filter((c) => c.method !== "GET").length, 0, "nothing sent before approval");
    const done = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "set_transaction_payouts", arguments: { ...args, approval_code: code } } });
    assert.notEqual(done.result.isError, true, done.result.content[0].text);
    const sent = rezen.filter((c) => c.method !== "GET");
    assert.deepEqual([sent.length, sent[0].method, sent[0].path, sent[0].key], [1, "PUT", `/api/v1/transactions/${TX}/payouts`, env.REZEN_API_KEY]);
    const who = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "whoami", arguments: {} } });
    assert.match(who.result.content[0].text, /Test/);
  }
});
