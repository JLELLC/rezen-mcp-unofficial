import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { after, before, test } from "node:test";

process.env.REZEN_API_KEY = "test-rezen-key-not-real";
process.env.CONNECTOR_PASSWORD = "correct horse battery";
process.env.REZEN_WRITE_ENABLED = "false"; // this file tests a host that made the connector read-only

const { default: mcp } = await import("../api/mcp.js");
const { default: wellKnown } = await import("../api/well-known.js");
const { default: register } = await import("../api/oauth/register.js");
const { default: authorize } = await import("../api/oauth/authorize.js");
const { default: token } = await import("../api/oauth/token.js");

// Fake reZEN: answer GETs to *.therealbrokerage.com, pass everything else to the real fetch.
const realFetch = globalThis.fetch;
const seen: { url: string; key: string | null; method: string }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.includes("therealbrokerage.com")) return realFetch(input, init);
  const headers = new Headers(init?.headers);
  seen.push({ url, key: headers.get("X-API-KEY"), method: init?.method ?? "GET" });
  const path = new URL(url).pathname;
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
  if (path.endsWith("/users/me"))
    return json({
      id: "11111111-2222-3333-4444-555555555555",
      firstName: "Test",
      birthDate: "1985-04-02",
      signingToken: "SECRET_SIGN",
      bankAccountNumber: "4111222233334444",
      stripeCustomerId: "cus_TEST",
      anniversaryDate: "2026-03-01",
      sponsors: [{ sponsor: { firstName: "Spon", lastName: "Sor", emailAddress: "s@example.com", bio: "x".repeat(5000) } }],
      applications: [{ commissionPlan: { name: "Wrong", annualCap: { amount: 1 } } }],
      offices: [{ name: "MS Office" }],
      planInfo: { commissionPlan: { name: "Standard 85/15", annualCap: { amount: 12000, currency: "USD" }, tiers: ["big table"] } },
    });
  if (path.includes("/transactions/participant/")) return json({ results: [{ id: "tx1", address: { street: "1 Main" } }] });
  if (path.endsWith("/api-keys")) return json([{ id: "k1", name: "Claude", createdAt: 1, expiresAt: "2027-12-15", key: "SHOULD_NOT_SHOW" }]);
  return new Response(JSON.stringify({ message: "nope" }), { status: 404 });
}) as typeof fetch;

const routes: Record<string, (req: any, res: any) => unknown> = {
  "/mcp": mcp,
  "/register": register,
  "/authorize": authorize,
  "/token": token,
  "/.well-known/oauth-protected-resource": (req, res) => ((req.url = "/x?doc=resource"), wellKnown(req, res)),
  "/.well-known/oauth-authorization-server": (req, res) => ((req.url = "/x?doc=as"), wellKnown(req, res)),
};

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString();
  if (!raw) return undefined;
  if ((req.headers["content-type"] ?? "").includes("json")) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw));
}

let server: Server;
let base = "";
before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    (req as any).body = await readBody(req);
    const h = routes[path];
    if (!h) {
      res.statusCode = 404;
      res.end();
      return;
    }
    await h(req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  base = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
});
after(() => server.close());

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

async function signIn(password = process.env.CONNECTOR_PASSWORD!) {
  const reg = await realFetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude" }),
  });
  assert.equal(reg.status, 201);
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const params = {
    client_id,
    redirect_uri: REDIRECT,
    response_type: "code",
    state: "xyz",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${base}/mcp`,
  };
  const page = await realFetch(`${base}/authorize?${new URLSearchParams(params)}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Connector password/);
  const post = await realFetch(`${base}/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, password }),
    redirect: "manual",
  });
  return { post, client_id, verifier };
}

test("discovery documents", async () => {
  const r = await realFetch(`${base}/.well-known/oauth-protected-resource`);
  const doc = (await r.json()) as any;
  assert.equal(doc.resource, `${base}/mcp`);
  const as = (await (await realFetch(`${base}/.well-known/oauth-authorization-server`)).json()) as any;
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
});

test("MCP refuses requests without a token", async () => {
  const r = await realFetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(r.status, 401);
  assert.match(r.headers.get("www-authenticate") ?? "", /resource_metadata=/);
});

test("registration refuses redirects to other sites", async () => {
  const r = await realFetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }),
  });
  assert.equal(r.status, 400);
});

test("wrong password is refused", async () => {
  const { post } = await signIn("wrong password here");
  assert.equal(post.status, 401);
});

test("full sign-in, token refresh and read-only tool calls", async () => {
  const { post, client_id, verifier } = await signIn();
  assert.equal(post.status, 200);
  const html = await post.text();
  assert.match(html, /Connected/);
  const href = html.match(/<a class="btn" href="([^"]+)"/)![1].replace(/&amp;/g, "&");
  const loc = new URL(href);
  assert.equal(loc.origin + loc.pathname, REDIRECT);
  assert.equal(loc.searchParams.get("state"), "xyz");
  const code = loc.searchParams.get("code")!;

  // Bad verifier fails
  const bad = await realFetch(`${base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: "x".repeat(43) }),
  });
  assert.equal(bad.status, 400);

  const tok = await realFetch(`${base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier }),
  });
  assert.equal(tok.status, 200);
  const t = (await tok.json()) as any;
  assert.ok(t.access_token && t.refresh_token);

  const ref = await realFetch(`${base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id }),
  });
  assert.equal(ref.status, 200);

  const call = async (body: unknown) => {
    const r = await realFetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${t.access_token}` },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 200);
    return (await r.json()) as any;
  };

  const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(init.result.serverInfo.name, "rezen");

  const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = list.result.tools.map((x: any) => x.name);
  assert.ok(names.includes("list_transactions"));
  for (const tl of list.result.tools) assert.equal(tl.annotations?.readOnlyHint, true, `${tl.name} should be read-only`);

  const txs = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_transactions", arguments: { group: "OPEN" } } });
  assert.match(txs.result.content[0].text, /1 Main/);

  const who = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "whoami", arguments: {} } });
  const whoText = who.result.content[0].text as string;
  assert.match(whoText, /Standard 85\/15/);
  assert.match(whoText, /12000 USD/);
  assert.match(whoText, /Spon Sor/);
  assert.match(whoText, /MS Office/);
  assert.match(whoText, /2026-03-01/);
  assert.doesNotMatch(whoText, /cus_TEST|1985-04-02|big table|xxxxx/);
  assert.ok(whoText.length < 2000, `whoami too long: ${whoText.length}`);

  const me = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "rezen_get", arguments: { service: "yenta", path: "users/me" } } });
  assert.doesNotMatch(me.result.content[0].text, /1985-04-02|SECRET_SIGN|4111222233334444/);
  assert.match(me.result.content[0].text, /Test/);

  // Nothing is off limits to read: the explorer passes money paths through to reZEN.
  const taxes = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "rezen_get", arguments: { service: "yenta", path: "agents/me/tax-forms-lite" } } });
  assert.ok(seen.some((s) => s.url.includes("tax-forms-lite")), JSON.stringify(taxes.result).slice(0, 200));

  // Every reZEN call was a GET with the key in the header, never in the URL.
  assert.ok(seen.length > 0);
  for (const s of seen) {
    assert.equal(s.method, "GET");
    assert.equal(s.key, process.env.REZEN_API_KEY);
    assert.ok(!s.url.includes(process.env.REZEN_API_KEY!));
  }
});
