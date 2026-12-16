import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { currentDeals, summarizeDraft } from "./deals.js";
import { getDraft, listDrafts } from "./drafts.js";
import { myAgentId, rezenGet } from "./rezen.js";
import { searchReference } from "./reference.js";
import { fail, HINTS, render, run, UUID } from "./tooling.js";

const id = (what: string) => z.string().regex(UUID).describe(what);
const paging = {
  page: z.number().int().min(0).default(0).describe("Page number, starting at 0"),
  page_size: z.number().int().min(1).max(100).default(20).describe("Results per page (1 to 100)"),
};

/** More read-only tools, one reZEN request each. */
export function registerReadTools(server: McpServer): void {
  // ---- Agents, teams and the directory (yenta) ----

  server.registerTool(
    "search_agents",
    {
      title: "Search Real agents",
      description: "Find active Real agents by name, email or phone. Use it to get an agent's reZEN id, for example before adding a co-agent the owner named.",
      inputSchema: {
        name: z.string().max(100).optional(),
        email: z.string().max(120).optional(),
        phone: z.string().max(30).optional(),
        state: z.string().max(30).optional().describe("State spelled out in capitals, e.g. MISSISSIPPI"),
        ...paging,
      },
      annotations: HINTS.read,
    },
    async ({ name, email, phone, state, page, page_size }) =>
      run(() => rezenGet("yenta", "agents/search/active", { name, email, phone, stateOrProvince: state ? [state] : undefined, pageNumber: page, pageSize: page_size })),
  );

  server.registerTool(
    "get_team",
    { title: "Get a team", description: "One reZEN team: its name, type, leader and settings.", inputSchema: { team_id: id("Team id") }, annotations: HINTS.read },
    async ({ team_id }) => run(() => rezenGet("yenta", `teams/${team_id}/without-agents`)),
  );

  server.registerTool(
    "list_team_members",
    { title: "List a team's members", description: "The agents on one reZEN team and their roles.", inputSchema: { team_id: id("Team id") }, annotations: HINTS.read },
    async ({ team_id }) => run(() => rezenGet("yenta", `teams/${team_id}/members`)),
  );




  // ---- Transactions (arrakis) ----

  server.registerTool(
    "list_current_transactions",
    { title: "My current deals", description: "My transactions that are in progress right now, plus the ones that closed most recently, as short summaries. Use get_transaction for one deal in full.", inputSchema: {}, annotations: HINTS.read },
    async () => run(() => currentDeals()),
  );

  server.registerTool(
    "list_transaction_agents",
    {
      title: "Agents on a deal",
      description: "The agents taking part in one transaction.",
      inputSchema: { transaction_id: id("Transaction id") },
      annotations: HINTS.read,
    },
    async ({ transaction_id }) => run(() => rezenGet("arrakis", `transactions/${transaction_id}/agent-participants`)),
  );



  // ---- Drafts (arrakis transaction builder) ----

  server.registerTool(
    "list_drafts",
    {
      title: "My drafts",
      description: "Listings or transactions I've started in reZEN and haven't submitted, as short summaries (up to 100). Drafts marked empty have nothing filled in. Use get_draft for one in full.",
      inputSchema: { type: z.enum(["LISTING", "TRANSACTION"]).default("LISTING") },
      annotations: HINTS.read,
    },
    async ({ type }) =>
      run(async () => {
        const page = await listDrafts(type);
        const drafts = page.results.map(summarizeDraft);
        return { type, returned: drafts.length, has_more: page.hasNext, empty_drafts: drafts.filter((d) => d.empty).length, drafts };
      }),
  );

  server.registerTool(
    "get_draft",
    {
      title: "Get one draft",
      description: "One draft in full, as reZEN has it stored: property, price, dates, commission, people and agents. Use it to review a draft with the owner before submit_draft.",
      inputSchema: { draft_id: id("Draft id, from list_drafts") },
      annotations: HINTS.read,
    },
    async ({ draft_id }) => run(() => getDraft(draft_id)),
  );

  // ---- Buyer records (arrakis) ----

  server.registerTool(
    "search_buyer_records",
    {
      title: "Search buyer records",
      description: "My buyer records: buyers I'm working with under a buyer agreement, before there's a contract.",
      inputSchema: {
        search: z.string().max(200).optional(),
        states: z.array(z.string().max(40)).max(10).optional().describe("Lifecycle states to include, as reZEN names them"),
        ...paging,
      },
      annotations: HINTS.read,
    },
    async ({ search, states, page, page_size }) =>
      run(async () => rezenGet("arrakis", "buyer-record", { searchText: search, lifecycleStates: states, ownerIds: [await myAgentId()], pageNumber: page, pageSize: page_size })),
  );

  server.registerTool(
    "get_buyer_record",
    { title: "Get a buyer record", description: "One buyer record and the people on it.", inputSchema: { buyer_record_id: id("Buyer record id") }, annotations: HINTS.read },
    async ({ buyer_record_id }) => run(() => rezenGet("arrakis", `buyer-record/${buyer_record_id}`)),
  );

  // ---- Checklists (sherlock) ----

  server.registerTool(
    "get_checklist_item",
    {
      title: "Get a checklist item",
      description: "One checklist item: what it asks for, whether it's done, and its documents.",
      inputSchema: { checklist_item_id: id("Checklist item id, from get_checklist") },
      annotations: HINTS.read,
    },
    async ({ checklist_item_id }) => run(() => rezenGet("sherlock", `checklists/checklist-items/${checklist_item_id}`)),
  );

  server.registerTool(
    "get_checklist_document",
    {
      title: "Get a checklist document",
      description: "Details of one document attached to a checklist item (name, versions, who uploaded it). It doesn't download the file.",
      inputSchema: { document_id: id("Checklist document id") },
      annotations: HINTS.read,
    },
    async ({ document_id }) => run(() => rezenGet("sherlock", `checklists/checklist-documents/${document_id}`)),
  );

  server.registerTool(
    "search_api_reference",
    {
      title: "Search Real's API reference",
      description:
        "Look up Real's own reference for the reZEN API: which endpoints exist and the exact fields each one takes. It reads documentation only, never account data. " +
        "Call it with just a service to see that service's groups of endpoints, then search for a word (for example signature, agreement, escrow) to see paths and request formats. " +
        "Services: arrakis (transactions), yenta (agents, teams), sherlock (checklists), keymaker (sign-in). Other Real services can be named by their subdomain.",
      inputSchema: {
        service: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).describe("Service name, such as arrakis"),
        search: z.string().max(100).optional().describe("Words to look for in the path, summary or group name"),
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
        limit: z.number().int().min(1).max(40).default(15).describe("Most endpoints to show with full request formats"),
      },
      annotations: HINTS.read,
    },
    async (q) => {
      try {
        // Documentation, not account data: field names such as "taxId" must show, so the privacy filter is skipped.
        return { content: [{ type: "text" as const, text: render(await searchReference(q), undefined, false) }] };
      } catch (e) {
        return fail(e);
      }
    },
  );
}
