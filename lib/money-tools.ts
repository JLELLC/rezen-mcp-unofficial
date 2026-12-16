import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { myAgentId, rezenGet } from "./rezen.js";
import { HINTS, run, UUID } from "./tooling.js";

const id = (what: string) => z.string().regex(UUID).describe(what);
const paging = {
  page: z.number().int().min(0).default(0).describe("Page number, starting at 0"),
  page_size: z.number().int().min(1).max(100).default(20).describe("Results per page (1 to 100)"),
};
const PRIVATE = "This is private financial information: show it only to the owner, in this conversation.";

/**
 * Read-only tools for the money records Real lets an agent's API key read: payouts
 * and payments on a deal, and revenue share. Real refuses payment details, tax forms,
 * bank accounts, deposits, API keys and sign-in settings to an agent key, so there are
 * no tools for those.
 */
export function registerMoneyReadTools(server: McpServer): void {








  // ---- Money on a deal (arrakis) ----

  server.registerTool(
    "get_payout_explanation",
    {
      title: "How a deal's payout is worked out",
      description: `reZEN's step-by-step explanation of the payout on one transaction, for the whole deal or one participant. ${PRIVATE}`,
      inputSchema: { transaction_id: id("Transaction id"), participant_id: id("Participant id, to explain one person's payout").optional() },
      annotations: HINTS.read,
    },
    async ({ transaction_id, participant_id }) =>
      run(() => rezenGet("arrakis", `transactions/${transaction_id}/payout-explanation${participant_id ? `/${participant_id}` : ""}`)),
  );

  server.registerTool(
    "get_transaction_payment_info",
    {
      title: "My payment on a deal",
      description: `What an agent is paid on one transaction and its status. Defaults to me. ${PRIVATE}`,
      inputSchema: { transaction_id: id("Transaction id"), agent_id: id("Agent id; leave out for me").optional() },
      annotations: HINTS.read,
    },
    async ({ transaction_id, agent_id }) => run(async () => rezenGet("arrakis", `transactions/${transaction_id}/payment-info/${agent_id ?? (await myAgentId())}`)),
  );


  const perDeal: [string, string, string, string][] = [
    ["get_paid_at_closing", "Paid at closing", "What was paid at closing on one transaction.", "paid-at-closing"],
    ["list_money_transfers", "Money transfers on a deal", "Money transfers recorded on one transaction.", "money-transfers"],
  ];
  for (const [name, title, description, path] of perDeal) {
    server.registerTool(
      name,
      { title, description: `${description} ${PRIVATE}`, inputSchema: { transaction_id: id("Transaction id") }, annotations: HINTS.read },
      async ({ transaction_id }) => run(() => rezenGet("arrakis", `transactions/${transaction_id}/${path}`)),
    );
  }


  // ---- Revenue share (arrakis) ----

  const rev = (path: (agentId: string) => string, query?: Record<string, string | number | boolean | undefined>) => async () =>
    rezenGet("arrakis", path(await myAgentId()), query);

  server.registerTool(
    "list_revshare_payments",
    { title: "My revenue share payments", description: `Revenue share payments I've received. ${PRIVATE}`, inputSchema: paging, annotations: HINTS.read },
    async ({ page, page_size }) => run(rev((a) => `revshares/${a}/payments`, { pageNumber: page, pageSize: page_size })),
  );

  server.registerTool(
    "get_revshare_payment",
    {
      title: "One revenue share payment",
      description: `One revenue share payment and what made it up. ${PRIVATE}`,
      inputSchema: { payment_id: id("Payment id, from list_revshare_payments"), ...paging },
      annotations: HINTS.read,
    },
    async ({ payment_id, page, page_size }) => run(rev((a) => `revshares/${a}/payments/${payment_id}`, { pageNumber: page, pageSize: page_size })),
  );

  server.registerTool(
    "get_pending_revshare_payment",
    { title: "My pending revenue share", description: `Revenue share I've earned that hasn't been paid yet. ${PRIVATE}`, inputSchema: {}, annotations: HINTS.read },
    async () => run(rev((a) => `revshares/${a}/payments/pending-overview`)),
  );

  server.registerTool(
    "get_revshare_by_tier",
    { title: "My revenue share by tier", description: `My revenue share earnings broken out by network tier. ${PRIVATE}`, inputSchema: {}, annotations: HINTS.read },
    async () => run(rev((a) => `revshares/${a}/by-tier`)),
  );

  server.registerTool(
    "list_revshare_contributors",
    {
      title: "Who contributes to my revenue share",
      description: `The agents at one tier of my network who generate revenue share for me. ${PRIVATE}`,
      inputSchema: { tier: z.number().int().min(1).max(5).default(1), ...paging },
      annotations: HINTS.read,
    },
    async ({ tier, page, page_size }) => run(rev((a) => `revshares/${a}/contributors/${tier}`, { pageNumber: page, pageSize: page_size })),
  );


  server.registerTool(
    "get_revshare_performance",
    { title: "My revenue share this month", description: `My current revenue share performance. ${PRIVATE}`, inputSchema: {}, annotations: HINTS.read },
    async () => run(rev((a) => `revshares/performance/${a}/revenue-share/current`)),
  );



}
