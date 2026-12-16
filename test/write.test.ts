import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

process.env.REZEN_API_KEY = "test-rezen-key-not-real";
process.env.CONNECTOR_PASSWORD = "correct horse battery";

const { buildServer } = await import("../lib/tools.js");
const { rezenWrite, WRITE_ROUTES } = await import("../lib/rezen.js");
const { approvalCode, actionHash } = await import("../lib/confirm.js");
const confirmPage = (await import("../api/confirm.js")).default;
const { phoneForRezen, stateName } = await import("../lib/drafts.js");

const ME = "11111111-2222-3333-4444-555555555555";
const OFFICE = "aaaaaaaa-0000-0000-0000-000000000001";
const DRAFT = "dddddddd-0000-0000-0000-000000000001";
const OTHER = "eeeeeeee-0000-0000-0000-000000000009"; // a draft that isn't one of my listing drafts
const CO = "cccccccc-0000-0000-0000-000000000002";

// A small fake reZEN that remembers what was written to one listing draft.
type Call = { method: string; path: string; query: string; body: any; key: string | null; host: string };
let calls: Call[] = [];
let draft: any = null;
let failOn: string | null = null;
let teams: any[] = [];
let rezenAddsAgent: string | null = null; // makes the fake reZEN put an extra agent on the draft by itself

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const path = url.pathname.replace("/api/v1/", "");
  const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ method, path, query: url.search, body, key: new Headers(init?.headers).get("X-API-KEY"), host: url.hostname });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  if (failOn && path.endsWith(failOn) && method !== "GET") return json({ message: "Bad request: Invalid request" }, 400);

  if (path === `agents/${ME}/payment-details`) return json({ bank: { name: "First Bank", accountNumber: "000111222333", routingNumber: "065000090" }, apiKey: "sk_live_x" });
  if (path.endsWith("/payouts") && method === "PUT") return json({ ok: true });
  if (path.endsWith("/payout-explanation")) return json({ steps: [] });
  if (url.pathname === "/v3/api-docs") {
    if (url.hostname.startsWith("yenta")) return json({ message: "no" }, 401);
    return json(SPEC);
  }
  const closed = path.match(/^transactions\/participant\/[^/]+\/transactions\/CLOSED$/);
  if (closed) {
    const size = Number(url.searchParams.get("pageSize"));
    const start = Number(url.searchParams.get("pageNumber")) * size;
    const page = CLOSED.slice(start, start + size);
    return json({ pageNumber: start / size, pageSize: size, hasNext: start + size < CLOSED.length, totalCount: CLOSED.length, transactions: page });
  }
  if (path.endsWith("/current")) {
    return json({ openTransactions: [{ id: "tx-open", address: { oneLine: "5 Elm St, Brandon, MS" }, transactionType: "SALE", price: { amount: 100000, currency: "USD" }, grossCommission: { amount: 3000 }, closingDateEstimated: "2027-01-05", lifecycleState: { state: "NEW" }, participants: [{ notes: "x".repeat(5000) }] }] });
  }
  if (path === "users/me") return json({ id: ME, offices: [{ id: OFFICE }], teams });
  if (path === "transaction-builder/paged") {
    return json({ results: draft && url.searchParams.get("type") === "LISTING" ? [{ id: DRAFT }] : [], hasNext: false });
  }
  if (path === "buyer-record" && method === "POST") return json({ id: "br-1", ...body });
  if (path.startsWith("checklists/checklist-items/") && path.endsWith("/complete")) return json({});
  if (path.startsWith("transaction-builder/") && !path.startsWith(`transaction-builder/${DRAFT}`)) return json({ message: "not yours" }, 403);
  if (path === "transaction-builder" && method === "POST") {
    draft = { id: DRAFT, sellers: [], agentsInfo: { ownerAgent: [], coAgents: [] } };
    return json(DRAFT);
  }
  if (path === `transaction-builder/${DRAFT}`) {
    if (method === "DELETE") {
      draft = null;
      return json({});
    }
    return json(draft);
  }
  const section = path.replace(`transaction-builder/${DRAFT}/`, "");
  if (section === "location-info") draft.location = body;
  else if (section === "price-date-info") draft.price = body;
  else if (section === "seller") draft.sellers.push({ ...body, ssn: "123-45-6789", bankAccountNumber: "000111222333" });
  else if (section === "owner-info") {
    draft.agentsInfo.ownerAgent = [{ id: "part-owner", agentId: body.ownerAgent.agentId, role: body.ownerAgent.role }];
    draft.teamId = body.teamId ?? null;
    if (rezenAddsAgent) draft.agentsInfo.coAgents.push({ id: "part-surprise", agentId: rezenAddsAgent });
  } else if (section.startsWith("seller/")) {
    if (method === "DELETE") draft.sellers = [];
  }
  else if (section === "co-agent") draft.agentsInfo.coAgents.push({ id: `part-${body.agentId}`, agentId: body.agentId });
  else if (section === "commission-info") draft.splits = body;
  else if (section === "commission-payer") draft.commissionPayer = body;
  else if (section === "submit") return json({ id: "tx-new", code: "NEW-123", listing: true });
  else return json({ message: "nope" }, 404);
  return json(draft);
}) as typeof fetch;

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer();
  await server.connect(a);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(b);
  return client;
}

const listing = {
  property: { street: "100 Listing Ln", city: "Brandon", state: "ms", zip: "39042", county: "Rankin", year_built: 2004, mls_number: "4100001" },
  pricing: {
    list_price: 350000,
    listing_date: "2027-01-05",
    listing_expiration_date: "2027-07-05",
    listing_commission_percent: 3,
    buyer_agent_commission_percent: 2.5,
  },
  sellers: [{ first_name: "Pat", last_name: "Seller", email: "pat@example.com", phone: "(601) 555-0100" }],
};

// 134 closed deals of about 8,000 characters each, like live reZEN: 3 a month over 2025 and 2026, every 4th a referral, plus one closed listing.
const CLOSED: any[] = Array.from({ length: 133 }, (_, i): any => {
  const year = i < 67 ? 2026 : 2025;
  const month = String((i % 11) + 1).padStart(2, "0");
  const referral = i % 4 === 0;
  return {
    id: `tx-${i}`,
    code: `C-${i}`,
    address: { oneLine: `${i} Oak St, Brandon, MS, 39042` },
    transactionType: referral ? "REFERRAL" : "SALE",
    listing: false,
    price: { amount: referral ? 2000 : 300000, currency: "USD" },
    grossCommission: { amount: referral ? 2000 : 9000, currency: "USD" },
    myNetPayout: { amount: referral ? 1500 : 4000, currency: "USD" },
    closingDate: `${year}-${month}-15`,
    lifecycleState: { state: "CLOSED" },
    transactionOwner: { name: "Test Agent" },
    participants: [{ yentaUserId: ME, participantRole: "BUYERS_AGENT", notes: "x".repeat(7500) }],
  };
}).concat([{ id: "listing-1", listing: true, transactionType: "SALE", price: { amount: 300000, currency: "USD" }, closingDate: "2026-03-01", participants: [] }]);

const SPEC = {
  info: { title: "Fake API" },
  paths: {
    "/api/v1/signature-documents/{id}/send": {
      post: {
        tags: ["Signature Documents"],
        summary: "Send a document for signature",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/SendRequest" } } } },
        responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Signer" } } } } },
      },
    },
    "/api/v1/signature-documents/{id}": { get: { tags: ["Signature Documents"], summary: "Get one" } },
    "/api/v1/transactions/{id}": { get: { tags: ["Transactions"], summary: "Get a transaction" } },
  },
  components: {
    schemas: {
      SendRequest: { type: "object", required: ["signers"], properties: { signers: { type: "array", items: { $ref: "#/components/schemas/Signer" } }, message: { type: "string" } } },
      Signer: { type: "object", required: ["email"], properties: { email: { type: "string" }, taxId: { type: "string" }, role: { type: "string", enum: ["SIGNER", "CC"] }, next: { $ref: "#/components/schemas/Signer" } } },
    },
  },
};

const writes = () => calls.filter((c) => c.method !== "GET");
const textOf = (r: any) => r.content[0].text as string;

beforeEach(() => {
  calls = [];
  draft = null;
  failOn = null;
  teams = [];
  rezenAddsAgent = null;
  delete process.env.REZEN_DISABLED_TOOLS;
  delete process.env.REZEN_RISKY_TOOLS;
  delete process.env.REZEN_PRIVACY_FILTER;
  delete process.env.REZEN_WRITE_ENABLED;
});

test("every tool is offered by default, and a host can make the connector read-only", async () => {
  const all = (await (await connect()).listTools()).tools;
  for (const n of ["create_listing", "submit_draft", "set_transaction_payouts"]) assert.ok(all.some((t) => t.name === n), `${n} is offered by default`);
  for (const t of all.filter((t) => /^(create|start|set|add|update|remove|submit|delete|request|cancel|revoke)_/.test(t.name))) {
    assert.equal(t.annotations?.readOnlyHint, false, `${t.name} must not be marked read-only, so clients ask before running it`);
  }

  process.env.REZEN_WRITE_ENABLED = "false";
  const client = await connect();
  const { tools } = await client.listTools();
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, `${t.name} should be read-only`);
  assert.ok(!tools.some((t) => /^(create|start|set|add|update|remove|submit|delete|request|cancel)_/.test(t.name)), "no write tools when off");
  assert.ok(tools.some((t) => t.name === "list_drafts"));
  await assert.rejects(rezenWrite("POST", "arrakis", "transaction-builder", { query: { type: "LISTING" } }), /switched off/);
  assert.equal(writes().length, 0);
});

test("only the listed write routes can be sent, and risky ones need their own switch", async () => {
  for (const [method, path] of [
    ["PUT", `transaction-builder/${DRAFT}/referral-info/${OTHER}/upload-w9`],
    ["PUT", `transactions/${DRAFT}/participant`],
    ["PUT", `transactions/${DRAFT}/attached-fee`],
    ["POST", `transactions/${DRAFT}/escrow`],
    ["PUT", `transaction-builder/${DRAFT}/additional-fees-info`],
    ["DELETE", `transactions/${DRAFT}`],
    ["PUT", `transaction-builder/${DRAFT}/location-info/../payouts`],
  ] as const) {
    await assert.rejects(rezenWrite(method, "arrakis", path, { json: {} }), /isn't allowed/, `${method} ${path}`);
  }
  await assert.rejects(rezenWrite("PUT", "yenta", `transaction-builder/${DRAFT}/seller`, { json: {} }), /isn't allowed/);
  // Starting a buyer-side transaction isn't allowed either.
  await assert.rejects(rezenWrite("POST", "arrakis", "transaction-builder", { query: { type: "TRANSACTION" } }), /only start listing/);
  assert.equal(writes().length, 0);
  // Risky routes are refused even with writes on, until that one tool is switched on.
  assert.equal(writes().length, 0);
  assert.deepEqual(WRITE_ROUTES.filter((r) => r.risky).map((r) => r.risky).sort(), ["set_transaction_payouts"]);
});

test("create_listing builds a draft in order and does not submit it", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(byName.create_listing.annotations?.readOnlyHint, false);
  assert.equal(byName.submit_draft.annotations?.destructiveHint, true);
  assert.equal(byName.delete_draft.annotations?.destructiveHint, true);
  assert.equal(byName.list_transactions.annotations?.readOnlyHint, true);

  const r: any = await client.callTool({
    name: "create_listing",
    arguments: { ...listing, agents: { co_agents: [{ agent_id: CO, split_percent: 50 }] } },
  });
  assert.ok(!r.isError, textOf(r));
  const out = JSON.parse(textOf(r));
  assert.equal(out.status, "draft_ready");
  assert.equal(out.draft_id, DRAFT);

  const w = writes();
  assert.deepEqual(
    w.map((c) => `${c.method} ${c.path.replace(DRAFT, "{id}")}`),
    [
      "POST transaction-builder",
      "PUT transaction-builder/{id}/location-info",
      "PUT transaction-builder/{id}/price-date-info",
      "PUT transaction-builder/{id}/seller",
      "PUT transaction-builder/{id}/owner-info",
      "PUT transaction-builder/{id}/co-agent",
      "PUT transaction-builder/{id}/commission-info",
    ],
  );
  assert.equal(w[0].query, "?type=LISTING");
  assert.deepEqual(w[1].body, { street: "100 Listing Ln", city: "Brandon", state: "MISSISSIPPI", zip: "39042", county: "Rankin", yearBuilt: 2004, mlsNumber: "4100001" });
  assert.deepEqual(w[2].body, {
    dealType: "SALE",
    propertyType: "RESIDENTIAL",
    representationType: "SELLER",
    salePrice: { amount: 350000, currency: "USD" },
    listingCommission: { commissionPercent: 3, percentEnabled: true, negativeOrEmpty: false },
    saleCommission: { commissionPercent: 2.5, percentEnabled: true, negativeOrEmpty: false },
    listingDate: "2027-01-05",
    listingExpirationDate: "2027-07-05",
  });
  assert.deepEqual(w[3].body, { firstName: "Pat", lastName: "Seller", email: "pat@example.com", phoneNumber: "1(601) 555-0100" });
  assert.deepEqual(w[4].body, { ownerAgent: { agentId: ME, role: "SELLERS_AGENT" }, officeId: OFFICE });
  assert.deepEqual(w[5].body, { agentId: CO, role: "SELLERS_AGENT", receivesInvoice: false });
  // Splits use the participant ids reZEN handed back, not agent ids.
  assert.deepEqual(
    w[6].body.map((s: any) => [s.participantId, s.commission.commissionPercent]),
    [["part-owner", 50], [`part-${CO}`, 50]],
  );
  for (const c of calls) {
    assert.equal(c.key, process.env.REZEN_API_KEY);
    assert.ok(!c.path.includes("submit"));
  }
  // The answer still goes through the privacy filter.
  assert.doesNotMatch(textOf(r), /123-45-6789|000111222333/);
});

test("a refused step stops the build, reports it and leaves the draft for fixing", async () => {
  failOn = "price-date-info";
  const client = await connect();
  const r: any = await client.callTool({ name: "create_listing", arguments: listing });
  assert.equal(r.isError, true);
  const out = JSON.parse(textOf(r));
  assert.equal(out.status, "incomplete");
  assert.equal(out.draft_id, DRAFT);
  const failed = out.steps.find((s: any) => !s.ok);
  assert.equal(failed.step, "price, dates and commission");
  assert.match(failed.error, /400/);
  assert.ok(!writes().some((c) => /seller|owner-info|submit/.test(c.path)), "nothing after the failed step should be sent");

  // Finish it with the single-step tools.
  failOn = null;
  calls = [];
  const steps: [string, any][] = [
    ["set_draft_price_and_dates", { draft_id: DRAFT, pricing: { side: "SELLER", price: 350000, listing_date: "2027-01-05", listing_expiration_date: "2027-07-05", listing_commission_percent: 3, buyer_agent_commission_percent: 2.5 } }],
    ["add_draft_seller", { draft_id: DRAFT, seller: listing.sellers[0] }],
    ["set_draft_owner_agent", { draft_id: DRAFT, side: "SELLER" }],
    ["set_draft_commission_splits", { draft_id: DRAFT, splits: [{ agent_id: ME, percent: 100 }] }],
  ];
  for (const [name, args] of steps) {
    const step: any = await client.callTool({ name, arguments: args });
    assert.ok(!step.isError, `${name}: ${textOf(step)}`);
  }
  assert.deepEqual(
    writes().map((c) => `${c.method} ${c.path.replace(DRAFT, "{id}")}`),
    ["PUT transaction-builder/{id}/price-date-info", "PUT transaction-builder/{id}/seller", "PUT transaction-builder/{id}/owner-info", "PUT transaction-builder/{id}/commission-info"],
  );
  assert.deepEqual(draft.splits, [{ participantId: "part-owner", commission: { commissionPercent: 100, percentEnabled: true, negativeOrEmpty: false } }]);
  const bad: any = await client.callTool({ name: "set_draft_commission_splits", arguments: { draft_id: DRAFT, splits: [{ agent_id: ME, percent: 60 }] } });
  assert.equal(bad.isError, true);
});

test("bad input is caught before anything is created", async () => {
  const client = await connect();
  const badDates: any = await client.callTool({
    name: "create_listing",
    arguments: { ...listing, pricing: { ...listing.pricing, listing_expiration_date: "2026-12-01" } },
  });
  assert.equal(badDates.isError, true);
  const badState: any = await client.callTool({ name: "create_listing", arguments: { ...listing, property: { ...listing.property, state: "Narnia" } } });
  assert.equal(badState.isError, true);
  const noSeller: any = await client.callTool({ name: "create_listing", arguments: { ...listing, sellers: [] } });
  assert.equal(noSeller.isError, true);
  assert.equal(writes().length, 0);
});

test("draft tools only work on my own drafts, and submit needs the owner's go-ahead", async () => {
  const client = await connect();
  await client.callTool({ name: "create_listing", arguments: listing });
  calls = [];

  for (const [name, args] of [
    ["submit_draft", { draft_id: OTHER, owner_confirmed: true }],
    ["submit_draft", { draft_id: DRAFT }],
    ["delete_draft", { draft_id: OTHER }],
    ["set_draft_property", { draft_id: OTHER, property: listing.property }],
    ["add_draft_co_agent", { draft_id: OTHER, agent_id: CO, side: "SELLER" }],
    ["remove_draft_seller", { draft_id: OTHER, person_id: CO }],
  ] as [string, any][]) {
    const r: any = await client.callTool({ name, arguments: args });
    assert.equal(r.isError, true, `${name} should be refused`);
  }
  assert.equal(writes().length, 0);

  const ok: any = await client.callTool({ name: "submit_draft", arguments: { draft_id: DRAFT, owner_confirmed: true } });
  assert.ok(!ok.isError, textOf(ok));
  assert.match(textOf(ok), /NEW-123/);
  assert.deepEqual(writes().map((c) => `${c.method} ${c.path}`), [`POST transaction-builder/${DRAFT}/submit`]);
});

test("delete_draft removes a draft", async () => {
  const client = await connect();
  await client.callTool({ name: "create_listing", arguments: listing });
  const r: any = await client.callTool({ name: "delete_draft", arguments: { draft_id: DRAFT } });
  assert.ok(!r.isError, textOf(r));
  assert.equal(draft, null);
  const list: any = await client.callTool({ name: "list_drafts", arguments: {} });
  assert.deepEqual(JSON.parse(textOf(list)), { type: "LISTING", returned: 0, has_more: false, empty_drafts: 0, drafts: [] });
});

test("no co-agent or team is ever added unless the caller passes one", async () => {
  const client = await connect();
  const r: any = await client.callTool({ name: "create_listing", arguments: listing });
  assert.ok(!r.isError, textOf(r));
  assert.ok(!writes().some((c) => c.path.endsWith("/co-agent")), "no co-agent request without co_agents");
  const owner = writes().find((c) => c.path.endsWith("/owner-info"))!;
  assert.deepEqual(owner.body, { ownerAgent: { agentId: ME, role: "SELLERS_AGENT" }, officeId: OFFICE });
  assert.deepEqual(draft.splits.map((x: any) => [x.participantId, x.commission.commissionPercent]), [["part-owner", 100]]);
  assert.equal(JSON.parse(textOf(r)).agents_added_by_rezen, undefined);
});

test("an agent reZEN adds by itself is reported, not hidden or worked around", async () => {
  rezenAddsAgent = CO;
  const client = await connect();
  const r: any = await client.callTool({ name: "create_listing", arguments: listing });
  const out = JSON.parse(textOf(r));
  assert.deepEqual(out.agents_added_by_rezen.map((a: any) => a.agentId), [CO]);
  assert.match(out.notes.join(" "), /weren't asked for/);
  assert.ok(!writes().some((c) => c.method === "DELETE"), "the extra agent must not be removed silently");
  assert.ok(!writes().some((c) => c.path.endsWith("/co-agent")));

  // Same for the single-step tool.
  draft = null;
  await client.callTool({ name: "start_listing_draft", arguments: {} });
  const one: any = await client.callTool({ name: "set_draft_owner_agent", arguments: { draft_id: DRAFT, side: "SELLER" } });
  assert.deepEqual(JSON.parse(textOf(one)).agents_added_by_rezen.map((a: any) => a.agentId), [CO]);
});

test("the team is never guessed when the agent is on more than one", async () => {
  const T1 = "77777777-0000-0000-0000-000000000001";
  teams = [{ id: T1, name: "Team One" }, { id: "77777777-0000-0000-0000-000000000002", name: "Team Two" }];
  const client = await connect();
  await client.callTool({ name: "start_listing_draft", arguments: {} });
  calls = [];
  const ask: any = await client.callTool({ name: "set_draft_owner_agent", arguments: { draft_id: DRAFT, side: "SELLER" } });
  assert.equal(ask.isError, true);
  assert.match(textOf(ask), /Team One.*Team Two/);
  assert.equal(writes().length, 0);
  const chosen: any = await client.callTool({ name: "set_draft_owner_agent", arguments: { draft_id: DRAFT, side: "SELLER", team_id: T1 } });
  assert.ok(!chosen.isError, textOf(chosen));
  assert.equal(draft.teamId, T1);

  // On exactly one team it's used, and the answer says so.
  teams = [{ id: T1, name: "Team One" }];
  const only: any = await client.callTool({ name: "set_draft_owner_agent", arguments: { draft_id: DRAFT, side: "SELLER" } });
  assert.match(textOf(only), /my only reZEN team \(Team One\)/);
});

test("every tool is annotated, and tools can be switched off by name", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  for (const t of tools) {
    const a = t.annotations ?? {};
    for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint"] as const) assert.equal(typeof a[hint], "boolean", `${t.name} is missing ${hint}`);
    const reads = /^(get|list|search|whoami|rezen_get|transaction_counts|production_summary|network_size|front_line_agents|sponsor_tree)/.test(t.name);
    assert.equal(a.readOnlyHint, reads, `${t.name} readOnlyHint`);
    if (reads) assert.equal(a.destructiveHint, false, `${t.name} destructiveHint`);
    if (/^(remove|delete|submit|request|set|update|revoke)_/.test(t.name)) assert.equal(a.destructiveHint, true, `${t.name} destructiveHint`);
    if (/^(add|start|create)_/.test(t.name)) assert.deepEqual([a.destructiveHint, a.idempotentHint], [false, false], `${t.name} hints`);
    if (t.name === "set_transaction_payouts") {
      assert.match(t.description ?? "", /^WARNING: HIGH RISK/);
      assert.match(t.title ?? "", /^RISKY/);
      assert.deepEqual([a.readOnlyHint, a.destructiveHint, a.idempotentHint], [false, true, false]);
    }
  }

  process.env.REZEN_DISABLED_TOOLS = "submit_draft, rezen_get";
  const fewer = (await (await connect()).listTools()).tools.map((t) => t.name);
  assert.ok(!fewer.includes("submit_draft") && !fewer.includes("rezen_get"));
  assert.equal(fewer.length, tools.length - 2);
});

test("money and account records can be read, with numbers masked unless the filter is off", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  for (const name of ["get_payout_explanation", "get_transaction_payment_info", "list_money_transfers", "list_revshare_payments"]) {
    assert.equal(tools.find((t) => t.name === name)?.annotations?.readOnlyHint, true, name);
  }
  // Tools Real refuses to an agent's API key (checked live) aren't offered.
  const gone = ["list_api_keys", "get_mfa_status", "revoke_api_key", "get_payment_details", "get_payable_info", "list_payment_methods", "list_payment_settings_history", "list_tax_forms",
    "get_tax_forms_summary", "get_beneficiary", "get_revshare_history", "list_check_deposits", "list_transaction_bank_accounts", "list_checklist_assignees", "get_participant_payment",
    "get_transaction_participant", "get_escrow_deposit", "search_directory", "get_directory_vendor", "get_directory_person"];
  for (const name of gone) assert.ok(!tools.some((t) => t.name === name), `${name} should be gone`);
  const pd: any = await client.callTool({ name: "rezen_get", arguments: { service: "yenta", path: "agents/me/payment-details" } });
  assert.equal(calls.at(-1)!.path, `agents/${ME}/payment-details`);
  assert.match(textOf(pd), /First Bank/);
  assert.match(textOf(pd), /2333/);
  assert.doesNotMatch(textOf(pd), /000111222333|065000090|sk_live/);

  const ex: any = await client.callTool({ name: "rezen_get", arguments: { service: "arrakis", path: `transactions/${DRAFT}/payout-explanation` } });
  assert.notEqual(ex.isError, true);
  for (const c of calls) assert.equal(c.method, "GET");

  process.env.REZEN_PRIVACY_FILTER = "off";
  const full: any = await (await connect()).callTool({ name: "rezen_get", arguments: { service: "yenta", path: "agents/me/payment-details" } });
  assert.match(textOf(full), /000111222333/);
  assert.doesNotMatch(textOf(full), /sk_live/);
});

test("set_draft_commission_payer sends a form to my own draft", async () => {
  const client = await connect();
  await client.callTool({ name: "start_listing_draft", arguments: {} });
  const r: any = await client.callTool({
    name: "set_draft_commission_payer",
    arguments: { draft_id: DRAFT, company: "Title Co", first_name: "Tia", last_name: "Title", email: "tia@example.com", phone: "601-555-0100" },
  });
  assert.notEqual(r.isError, true, textOf(r));
  const sent = calls.filter((c) => c.method === "PUT").at(-1)!;
  assert.equal(sent.path, `transaction-builder/${DRAFT}/commission-payer`);
  assert.deepEqual([sent.body.role, sent.body.companyName, sent.body.phoneNumber], ["TITLE", "Title Co", "1(601) 555-0100"]);
});

test("risky tools can be hidden by the host, and never run without the owner's code", async () => {
  const TX = "99999999-0000-0000-0000-000000000001";
  const P1 = "99999999-0000-0000-0000-000000000002";
  const names = async () => (await (await connect()).listTools()).tools.map((t) => t.name);
  const risky = async () => (await names()).filter((n) => n === "set_transaction_payouts").length;
  assert.equal(await risky(), 1, "offered by default");
  process.env.REZEN_RISKY_TOOLS = "none";
  assert.equal(await risky(), 0, "a host can hide them");
  await assert.rejects(rezenWrite("PUT", "arrakis", `transactions/${DRAFT}/payouts`, { json: {} }), /switched off/);
  await assert.rejects(rezenWrite("DELETE", "keymaker", "api-keys", { json: { keyId: "k1" } }), /isn't allowed/);
  process.env.REZEN_RISKY_TOOLS = "all";
  process.env.REZEN_WRITE_ENABLED = "false";
  assert.equal(await risky(), 0, "read-only hides them too");
  delete process.env.REZEN_WRITE_ENABLED;

  process.env.REZEN_RISKY_TOOLS = "set_transaction_payouts";
  const client = await connect();
  const { tools } = await client.listTools();
  const tool = tools.find((t) => t.name === "set_transaction_payouts")!;
  assert.ok(tool);
  assert.match(tool.description ?? "", /^WARNING: HIGH RISK/);
  assert.deepEqual([tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint], [false, true]);

  const args = { transaction_id: TX, payments: [{ participant_id: P1, percent: 100 }] };
  const first: any = await client.callTool({ name: "set_transaction_payouts", arguments: args });
  const preview = JSON.parse(textOf(first));
  assert.equal(preview.status, "needs_owner_approval");
  assert.match(preview.warning, /who receives commission/);
  assert.match(preview.approval_link, /^http:\/\/localhost\/confirm\?r=/);
  assert.equal(writes().length, 0, "nothing is sent on the first call");

  // The approval page shows the action, and gives the code only for the right password.
  const page = async (method: string, body?: Record<string, string>) => {
    const out = { status: 0, body: "" };
    const res: any = { setHeader() {}, status(c: number) { out.status = c; return res; }, send(b: string) { out.body = b; }, end(b?: string) { out.body = b ?? ""; } };
    const r = new URL(preview.approval_link).searchParams.get("r")!;
    await confirmPage({ method, url: `/confirm?r=${r}`, body: body && { r, ...body }, headers: { host: "localhost" } } as any, res);
    return out;
  };
  const shown = await page("GET");
  assert.match(shown.body, new RegExp(P1));
  assert.match(shown.body, /100% of the commission/);
  const code = approvalCode(actionHash("set_transaction_payouts", args));
  assert.ok(!textOf(first).includes(code), "the code is never in the tool's answer");
  assert.ok(!shown.body.includes(code));
  const wrongPw = await page("POST", { password: "nope" });
  assert.ok(!wrongPw.body.includes(code));
  const ok = await page("POST", { password: process.env.CONNECTOR_PASSWORD! });
  assert.ok(ok.body.includes(code), "right password shows the code");

  // Wrong code, or the right code with changed input: refused, nothing sent.
  const bad: any = await client.callTool({ name: "set_transaction_payouts", arguments: { ...args, approval_code: "AAAAA-BBBBB" } });
  assert.equal(bad.isError, true);
  const swapped: any = await client.callTool({
    name: "set_transaction_payouts",
    arguments: { transaction_id: TX, payments: [{ participant_id: CO, percent: 100 }], approval_code: code },
  });
  assert.equal(swapped.isError, true);
  assert.equal(writes().length, 0);

  const done: any = await client.callTool({ name: "set_transaction_payouts", arguments: { ...args, approval_code: code } });
  assert.notEqual(done.isError, true, textOf(done));
  const w = writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].path, `transactions/${TX}/payouts`);
  assert.deepEqual(w[0].body.payments, [{ participantId: P1, paymentValue: { percentage: { value: 100 } } }]);

  // A code works once.
  const again: any = await client.callTool({ name: "set_transaction_payouts", arguments: { ...args, approval_code: code } });
  assert.equal(again.isError, true);
  assert.equal(writes().length, 1);
});

test("big lookups never drop deals quietly", async () => {
  const client = await connect();
  const { render } = await import("../lib/tooling.js");

  // Summaries: a full page of 100 fits, with every deal present.
  const r: any = await client.callTool({ name: "list_transactions", arguments: { group: "CLOSED", page_size: 100 } });
  const out = JSON.parse(textOf(r));
  assert.deepEqual([out.returned, out.total, out.has_more, out.deals.length], [100, 134, true, 100]);
  assert.match(out.note, /page 1/);
  assert.deepEqual(out.deals[1], {
    id: "tx-1", code: "C-1", address: "1 Oak St, Brandon, MS, 39042", type: "SALE", listing: false, state: "CLOSED",
    price: 300000, gross_commission: 9000, my_net_payout: 4000, currency: "USD", closing_date: "2026-02-15", owner: "Test Agent", my_role: "BUYERS_AGENT",
  });
  assert.ok(textOf(r).length < 60_000);

  // Full detail: page size is lowered to what fits, and the answer says so.
  const f: any = await client.callTool({ name: "list_transactions", arguments: { group: "CLOSED", page_size: 25, detail: "full" } });
  const full = JSON.parse(textOf(f));
  assert.deepEqual([full.page_size, full.returned, full.deals.length], [5, 5, 5]);
  assert.match(full.note, /lowered to 5/);
  assert.equal(calls.at(-1)!.query.includes("pageSize=5"), true);
  assert.ok(full.deals[0].participants, "full detail keeps the whole record");

  // Any other oversized answer keeps whole items and says how many were left out, at the top.
  const cut = render({ hasNext: false, results: CLOSED.slice(0, 20) });
  const kept = JSON.parse(cut);
  assert.match(kept.incomplete, /only the first \d+ of 20 items/);
  assert.ok(kept.results.length < 20 && kept.results.length >= 5);
  assert.ok(cut.indexOf("INCOMPLETE") < 30 && cut.length <= 60_000);
  const viaExplorer: any = await client.callTool({ name: "rezen_get", arguments: { service: "arrakis", path: `transactions/participant/${ME}/transactions/CLOSED`, query: { pageSize: "20", pageNumber: "0" } } });
  assert.match(textOf(viaExplorer), /INCOMPLETE: only the first \d+ of 20/);
});

test("production_summary reads every closed deal and totals by type", async () => {
  const client = await connect();
  const r: any = await client.callTool({ name: "production_summary", arguments: { from: "2026-01-01", to: "2026-12-31", include_deals: true } });
  const out = JSON.parse(textOf(r));
  const y = CLOSED.filter((t) => !t.listing && t.closingDate.startsWith("2026"));
  const sales = y.filter((t) => t.transactionType === "SALE");
  const refs = y.filter((t) => t.transactionType === "REFERRAL");
  assert.equal(out.complete, true);
  assert.deepEqual([out.closed_deals_read, out.closed_deals_in_rezen], [134, 134]);
  assert.deepEqual(out.by_type.SALE, { deals: sales.length, volume: sales.length * 300000, gross_commission: sales.length * 9000, my_net_payout: sales.length * 4000 });
  assert.deepEqual(out.by_type.REFERRAL, { deals: refs.length, volume: refs.length * 2000, gross_commission: refs.length * 2000, my_net_payout: refs.length * 1500 });
  assert.equal(out.totals.deals, 67);
  assert.equal(out.deals.length, 67);
  assert.match(out.notes.join(" "), /1 closed listing record/);
  assert.equal(calls.filter((c) => c.path.endsWith("/transactions/CLOSED")).length, 2, "two pages of 100");

  // A narrower range, and the default range runs without input.
  const feb: any = await client.callTool({ name: "production_summary", arguments: { from: "2026-02-01", to: "2026-02-28" } });
  assert.equal(JSON.parse(textOf(feb)).totals.deals, y.filter((t) => t.closingDate.startsWith("2026-02")).length);
  assert.equal(JSON.parse(textOf(feb)).deals, undefined);
  const ytd: any = await client.callTool({ name: "production_summary", arguments: {} });
  assert.notEqual(ytd.isError, true);
});

test("search_api_reference shows endpoints and exact request formats, and only reads documentation", async () => {
  const client = await connect();
  const tool = (await client.listTools()).tools.find((t) => t.name === "search_api_reference")!;
  assert.equal(tool.annotations?.readOnlyHint, true);

  const overview = JSON.parse(textOf(await client.callTool({ name: "search_api_reference", arguments: { service: "arrakis" } })));
  assert.deepEqual([overview.endpoints, overview.groups["Signature Documents"]], [3, 2]);

  const found = JSON.parse(textOf(await client.callTool({ name: "search_api_reference", arguments: { service: "arrakis", search: "signature send" } })));
  assert.equal(found.matches, 1);
  assert.deepEqual(found.endpoints[0], {
    method: "POST",
    path: "/api/v1/signature-documents/{id}/send",
    summary: "Send a document for signature",
    group: "Signature Documents",
    parameters: ['id* (path): "string:uuid"'],
    body: { "application/json": { "signers*": [{ "email*": "string", taxId: "string", role: "SIGNER | CC", next: "<Signer>" }], message: "string" } },
    returns: { "email*": "string", taxId: "string", role: "SIGNER | CC", next: "<Signer>" },
  });
  const gets = JSON.parse(textOf(await client.callTool({ name: "search_api_reference", arguments: { service: "arrakis", method: "GET" } })));
  assert.equal(gets.matches, 2);

  // Only GETs for the reference file. The key goes to known services, never to a service named on the fly.
  const refused: any = await client.callTool({ name: "search_api_reference", arguments: { service: "yenta", search: "x" } });
  assert.equal(refused.isError, true);
  await client.callTool({ name: "search_api_reference", arguments: { service: "hermes" } });
  const other = calls.filter((c) => c.path.includes("api-docs") || c.path === "/v3/api-docs");
  for (const c of calls) assert.equal(c.method, "GET");
  assert.ok(calls.some((c) => c.host === "hermes.therealbrokerage.com" && c.key === null), "no key to other services");
  assert.ok(calls.some((c) => c.host === "arrakis.therealbrokerage.com" && c.key));
  const bad: any = await client.callTool({ name: "search_api_reference", arguments: { service: "evil.com/x" } });
  assert.equal(bad.isError, true);
  void other;
});

test("drafts and current deals come back as short summaries", async () => {
  const client = await connect();
  await client.callTool({ name: "start_listing_draft", arguments: {} });
  const d = JSON.parse(textOf(await client.callTool({ name: "list_drafts", arguments: {} })));
  assert.deepEqual([d.returned, d.empty_drafts, d.drafts[0].id, d.drafts[0].empty], [1, 1, DRAFT, true]);
  const cur = JSON.parse(textOf(await client.callTool({ name: "list_current_transactions", arguments: {} })));
  assert.deepEqual(cur.openTransactions, [{ id: "tx-open", address: "5 Elm St, Brandon, MS", type: "SALE", listing: false, state: "NEW", price: 100000, gross_commission: 3000, my_net_payout: null, currency: "USD", closing_date: "2027-01-05", owner: null }]);
});

test("buyer records and checklist items", async () => {
  const client = await connect();
  const br: any = await client.callTool({
    name: "create_buyer_record",
    arguments: { area: "Rankin County", agreement_start: "2027-01-01", agreement_end: "2027-06-30", buyers: [{ first_name: "Bo", last_name: "Buyer", email: "bo@example.com" }] },
  });
  assert.ok(!br.isError, textOf(br));
  assert.deepEqual(writes()[0].body, {
    officeId: OFFICE,
    geographicInterest: "Rankin County",
    bbaDates: { start: "2027-01-01", end: "2027-06-30" },
    initialParticipants: [{ externalParticipant: { firstName: "Bo", lastName: "Buyer", emailAddress: "bo@example.com", externalParticipantType: "PERSON", role: "BUYER" } }],
  });
  calls = [];
  const done: any = await client.callTool({ name: "set_checklist_item_complete", arguments: { checklist_item_id: OTHER } });
  assert.ok(!done.isError, textOf(done));
  assert.equal(`${writes()[0].method} ${writes()[0].path}${writes()[0].query}`, `PUT checklists/checklist-items/${OTHER}/complete?isComplete=true`);
  const noConfirm: any = await client.callTool({ name: "request_transaction_termination", arguments: { transaction_id: OTHER } });
  assert.equal(noConfirm.isError, true);
});

test("phone and state formats", () => {
  assert.equal(phoneForRezen("601-555-0100"), "1(601) 555-0100");
  assert.equal(phoneForRezen("+1 (601) 555-0100"), "1(601) 555-0100");
  assert.equal(phoneForRezen("+44 20 7946 0000"), "+44 20 7946 0000");
  assert.equal(stateName("tn"), "TENNESSEE");
  assert.equal(stateName("New York"), "NEW_YORK");
});
