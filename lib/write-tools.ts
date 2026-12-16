import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  agentsSchema,
  assertMyDraft,
  builderPath,
  createListingDraft,
  getDraft,
  locationBody,
  personBody,
  personSchema,
  phoneForRezen,
  priceBody,
  priceSchema,
  pricingSchema,
  propertySchema,
  setOwnerAgent,
  splitsFromAgents,
  watchAgents,
} from "./drafts.js";
import { myAgentId, rezenGet, rezenWrite, RezenError } from "./rezen.js";
import { fail, HINTS, run, text, UUID } from "./tooling.js";

const id = (what: string) => z.string().regex(UUID).describe(what);
const draftId = id("Draft id, from list_drafts or the tool that started the draft");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ownerConfirmed = z.literal(true).describe("true only if the owner saw exactly what this will do and told you to do it, in this conversation");
const DRAFT_ONLY = "Works on my own unsubmitted drafts only.";

/** Make a change to one of my drafts and hand back the draft as reZEN now has it. */
async function onDraft(draft: string, change: () => Promise<unknown>) {
  return run(async () => {
    await assertMyDraft(draft);
    await change();
    return { status: "saved", draft_id: draft, draft: await getDraft(draft) };
  });
}

/** Write tools, one reZEN request each. Not registered when the host sets REZEN_WRITE_ENABLED=false. */
export function registerWriteTools(server: McpServer): void {
  // ---- Drafts: starting one ----

  server.registerTool(
    "create_listing",
    {
      title: "Create a listing draft (all steps)",
      description:
        "The one multi-step tool: builds a whole new listing as a private draft by running the single-step draft tools in order (start, property, price and dates, sellers, me as listing agent, commission split). " +
        "It does NOT submit. It returns the draft so the owner can check it, then submit_draft makes it real. " +
        "No co-agent is ever added unless the owner named one and it is passed in agents.co_agents. " +
        "Ask the owner for anything you don't have. Never guess a price, date, commission, split or seller detail.",
      inputSchema: {
        property: propertySchema,
        pricing: pricingSchema,
        sellers: z.array(personSchema).min(1).max(6).describe("Everyone selling the property, as named on the listing agreement"),
        agents: agentsSchema.default({ co_agents: [] }),
      },
      annotations: HINTS.add,
    },
    async ({ property, pricing, sellers, agents }) => {
      try {
        const r = await createListingDraft({ property, pricing, sellers, agents });
        return text(r, r.status !== "draft_ready");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "start_listing_draft",
    {
      title: "Start an empty listing draft",
      description: "Start a new, empty listing draft in reZEN and return its id. Fill it in with the set_draft_ and add_draft_ tools. Nothing is submitted.",
      inputSchema: {},
      annotations: HINTS.add,
    },
    async () =>
      run(async () => {
        const made = await rezenWrite("POST", "arrakis", "transaction-builder", { query: { type: "LISTING" } });
        const draft = String(typeof made === "object" && made ? ((made as Record<string, unknown>).id ?? "") : made).replace(/"/g, "").trim();
        if (!UUID.test(draft)) throw new RezenError("reZEN didn't return an id for the new draft. Check list_drafts before trying again.");
        return { status: "started", draft_id: draft };
      }),
  );

  server.registerTool(
    "start_draft_from_transaction",
    {
      title: "Start a draft from a listing or transaction",
      description:
        "Start a new draft that copies an existing listing or transaction, for example to put a listing under contract. The original isn't changed. Returns the new draft.",
      inputSchema: { transaction_id: id("Id of the listing or transaction to copy") },
      annotations: HINTS.add,
    },
    async ({ transaction_id }) => run(() => rezenWrite("POST", "arrakis", builderPath(transaction_id, "/transaction-to-builder"))),
  );

  // ---- Drafts: filling one in ----

  server.registerTool(
    "set_draft_property",
    {
      title: "Set a draft's property",
      description: `Set the property address, county, year built and MLS number on a draft. Replaces what was there. ${DRAFT_ONLY}`,
      inputSchema: { draft_id: draftId, property: propertySchema },
      annotations: HINTS.set,
    },
    async ({ draft_id, property }) => onDraft(draft_id, () => rezenWrite("PUT", "arrakis", builderPath(draft_id, "/location-info"), { json: locationBody(property) })),
  );

  server.registerTool(
    "set_draft_price_and_dates",
    {
      title: "Set a draft's price, dates and commission",
      description: `Set the price, the key dates, both commission percents and which side I represent. Replaces what was there, so send every value. ${DRAFT_ONLY}`,
      inputSchema: { draft_id: draftId, pricing: priceSchema },
      annotations: HINTS.set,
    },
    async ({ draft_id, pricing }) => onDraft(draft_id, () => rezenWrite("PUT", "arrakis", builderPath(draft_id, "/price-date-info"), { json: priceBody(pricing) })),
  );

  for (const who of ["seller", "buyer"] as const) {
    server.registerTool(
      `add_draft_${who}`,
      {
        title: `Add a ${who} to a draft`,
        description: `Add one ${who} to a draft. Calling it again adds another ${who}. ${DRAFT_ONLY}`,
        inputSchema: { draft_id: draftId, [who]: personSchema } as { draft_id: typeof draftId } & Record<string, typeof personSchema>,
        annotations: HINTS.add,
      },
      async (args) => {
        const a = args as Record<string, unknown>;
        const draft = a.draft_id as string;
        return onDraft(draft, () => rezenWrite("PUT", "arrakis", builderPath(draft, `/${who}`), { json: personBody(a[who] as z.infer<typeof personSchema>) }));
      },
    );

    server.registerTool(
      `update_draft_${who}`,
      {
        title: `Update a ${who} on a draft`,
        description: `Replace the details of one ${who} already on a draft. Send every detail, not only the changed ones. ${DRAFT_ONLY}`,
        inputSchema: { draft_id: draftId, person_id: id(`The ${who}'s id on the draft, from get_draft`), details: personSchema },
        annotations: HINTS.set,
      },
      async ({ draft_id, person_id, details }) =>
        onDraft(draft_id, () => rezenWrite("PUT", "arrakis", builderPath(draft_id, `/${who}/${person_id}`), { json: personBody(details) })),
    );

    server.registerTool(
      `remove_draft_${who}`,
      {
        title: `Remove a ${who} from a draft`,
        description: `Take one ${who} off a draft. ${DRAFT_ONLY}`,
        inputSchema: { draft_id: draftId, person_id: id(`The ${who}'s id on the draft, from get_draft`) },
        annotations: HINTS.remove,
      },
      async ({ draft_id, person_id }) => onDraft(draft_id, () => rezenWrite("DELETE", "arrakis", builderPath(draft_id, `/${who}/${person_id}`))),
    );
  }

  server.registerTool(
    "set_draft_owner_agent",
    {
      title: "Set me as a draft's agent",
      description:
        "Put me (the owner of this connector) on a draft as its agent, with my reZEN office. It adds nobody else. " +
        `If reZEN itself puts another agent on the draft, the answer says so. ${DRAFT_ONLY}`,
      inputSchema: {
        draft_id: draftId,
        side: z.enum(["SELLER", "BUYER"]).describe("Which side I represent. Must match the draft's price section."),
        team_id: id("reZEN team id. Only needed if I'm on more than one team.").optional(),
      },
      annotations: HINTS.set,
    },
    async ({ draft_id, side, team_id }) =>
      run(async () => {
        await assertMyDraft(draft_id);
        const watched = await watchAgents(draft_id, [await myAgentId()], async () => (await setOwnerAgent(draft_id, side, team_id)).teamNote);
        return { status: "saved", draft_id, ...watched };
      }),
  );

  server.registerTool(
    "add_draft_co_agent",
    {
      title: "Add a co-agent to a draft",
      description:
        "Add one other Real agent to a draft as a co-agent. Only for an agent the owner named for this deal: never add one because they were on earlier deals. " +
        `Set the commission split afterward with set_draft_commission_splits. ${DRAFT_ONLY}`,
      inputSchema: {
        draft_id: draftId,
        agent_id: id("The co-agent's reZEN id, from search_agents"),
        side: z.enum(["SELLER", "BUYER"]).describe("Which side the co-agent is on"),
      },
      annotations: HINTS.add,
    },
    async ({ draft_id, agent_id, side }) =>
      run(async () => {
        await assertMyDraft(draft_id);
        const watched = await watchAgents(draft_id, [agent_id], () =>
          rezenWrite("PUT", "arrakis", builderPath(draft_id, "/co-agent"), {
            json: { agentId: agent_id, role: side === "SELLER" ? "SELLERS_AGENT" : "BUYERS_AGENT", receivesInvoice: false },
          }).then(() => undefined),
        );
        return { status: "saved", draft_id, ...watched };
      }),
  );

  server.registerTool(
    "remove_draft_co_agent",
    {
      title: "Remove a co-agent from a draft",
      description: `Take one co-agent off a draft. Use the co-agent's id on the draft (from get_draft), not their agent id. ${DRAFT_ONLY}`,
      inputSchema: { draft_id: draftId, co_agent_id: id("The co-agent's id on the draft") },
      annotations: HINTS.remove,
    },
    async ({ draft_id, co_agent_id }) => onDraft(draft_id, () => rezenWrite("DELETE", "arrakis", builderPath(draft_id, `/co-agent/${co_agent_id}`))),
  );

  server.registerTool(
    "set_draft_commission_splits",
    {
      title: "Set how agents split the commission on a draft",
      description:
        "Set each agent's share of the agent commission on a draft, as percents that add up to 100. Every agent listed must already be on the draft. " +
        `This is the deal's split between agents, not a payout. Replaces what was there. ${DRAFT_ONLY}`,
      inputSchema: {
        draft_id: draftId,
        splits: z
          .array(z.object({ agent_id: id("Agent's reZEN id"), percent: z.number().min(0).max(100) }))
          .min(1)
          .max(8),
      },
      annotations: HINTS.set,
    },
    async ({ draft_id, splits }) =>
      onDraft(draft_id, async () => rezenWrite("PUT", "arrakis", builderPath(draft_id, "/commission-info"), { json: splitsFromAgents(await getDraft(draft_id), splits) })),
  );

  server.registerTool(
    "set_draft_title_company",
    {
      title: "Set a draft's title company contact",
      description: `Set the title or closing company and its contact person on a draft. Replaces what was there. ${DRAFT_ONLY}`,
      inputSchema: {
        draft_id: draftId,
        company: z.string().min(1).max(120),
        first_name: z.string().min(1).max(60),
        last_name: z.string().min(1).max(60),
        email: z.string().email().max(120),
        phone: z.string().max(30).optional(),
      },
      annotations: HINTS.set,
    },
    async ({ draft_id, company, first_name, last_name, email, phone }) =>
      onDraft(draft_id, () =>
        rezenWrite("PUT", "arrakis", builderPath(draft_id, "/title"), {
          json: { company, firstName: first_name, lastName: last_name, email, ...(phone ? { phoneNumber: phoneForRezen(phone) } : {}) },
        }),
      ),
  );

  server.registerTool(
    "set_draft_commission_payer",
    {
      title: "Set who pays the commission on a draft",
      description:
        `Set the party that pays the commission on a draft, usually the title company. Buyer-side drafts need this before reZEN accepts them. It doesn't set where anyone is paid. ${DRAFT_ONLY}`,
      inputSchema: {
        draft_id: draftId,
        role: z.enum(["TITLE", "SELLER", "LANDLORD", "OTHER_AGENT", "REAL"]).default("TITLE"),
        company: z.string().min(1).max(120),
        first_name: z.string().min(1).max(60),
        last_name: z.string().min(1).max(60),
        email: z.string().email().max(120),
        phone: z.string().min(7).max(30),
      },
      annotations: HINTS.set,
    },
    async ({ draft_id, role, company, first_name, last_name, email, phone }) =>
      onDraft(draft_id, () =>
        rezenWrite("PUT", "arrakis", builderPath(draft_id, "/commission-payer"), {
          form: { role, companyName: company, firstName: first_name, lastName: last_name, email, phoneNumber: phoneForRezen(phone), receivesInvoice: "true" },
        }),
      ),
  );

  server.registerTool(
    "set_draft_personal_deal",
    {
      title: "Mark a draft as a personal deal",
      description: `Say whether a draft is a personal deal (I'm buying or selling my own property). ${DRAFT_ONLY}`,
      inputSchema: { draft_id: draftId, personal_deal: z.boolean() },
      annotations: HINTS.set,
    },
    async ({ draft_id, personal_deal }) =>
      onDraft(draft_id, () => rezenWrite("PUT", "arrakis", builderPath(draft_id, "/personal-deal-info"), { json: { isPersonalDeal: personal_deal } })),
  );

  server.registerTool(
    "add_draft_transaction_coordinator",
    {
      title: "Add a transaction coordinator to a draft",
      description: `Add one transaction coordinator to a draft, by their reZEN user id. Only for a coordinator the owner named. ${DRAFT_ONLY}`,
      inputSchema: { draft_id: draftId, user_id: id("The coordinator's reZEN user id") },
      annotations: HINTS.add,
    },
    async ({ draft_id, user_id }) => onDraft(draft_id, () => rezenWrite("POST", "arrakis", builderPath(draft_id, `/transaction-coordinator/${user_id}`))),
  );

  // ---- Drafts: finishing ----

  server.registerTool(
    "submit_draft",
    {
      title: "Submit a draft to reZEN",
      description:
        "Submit one of my drafts. This makes it a real listing or transaction at the brokerage: it gets a checklist, the broker team can see it, and it can't be deleted afterward (only terminated). " +
        "Only call this after the owner has seen the draft in this conversation and clearly said to submit it. If they haven't, show them get_draft and ask.",
      inputSchema: { draft_id: draftId, owner_confirmed: ownerConfirmed },
      annotations: HINTS.final,
    },
    async ({ draft_id }) =>
      run(async () => {
        await assertMyDraft(draft_id);
        return { status: "submitted", result: await rezenWrite("POST", "arrakis", builderPath(draft_id, "/submit")) };
      }),
  );

  server.registerTool(
    "delete_draft",
    {
      title: "Delete a draft",
      description: "Delete one of my unsubmitted drafts from reZEN. This can't be undone. It can't delete anything that was submitted.",
      inputSchema: { draft_id: draftId },
      annotations: HINTS.remove,
    },
    async ({ draft_id }) =>
      run(async () => {
        await assertMyDraft(draft_id);
        await rezenWrite("DELETE", "arrakis", builderPath(draft_id));
        return { status: "deleted", draft_id };
      }),
  );

  // ---- Buyer records ----

  const buyer = z.object({
    first_name: z.string().min(1).max(60),
    last_name: z.string().min(1).max(60),
    email: z.string().email().max(120),
    phone: z.string().max(30).optional(),
  });
  const buyerBody = (b: z.infer<typeof buyer>) => ({
    externalParticipant: {
      firstName: b.first_name.trim(),
      lastName: b.last_name.trim(),
      emailAddress: b.email.trim(),
      ...(b.phone ? { phoneNumber: phoneForRezen(b.phone) } : {}),
      externalParticipantType: "PERSON",
      role: "BUYER",
    },
  });
  const day = (what: string) => z.string().regex(DATE, "Use YYYY-MM-DD").describe(`${what}, as YYYY-MM-DD`);

  server.registerTool(
    "create_buyer_record",
    {
      title: "Create a buyer record",
      description:
        "Create a buyer record: a buyer I'm working with under a buyer agreement, before there's a contract. reZEN starts buyer-side transactions from one of these. It's created under my office.",
      inputSchema: {
        area: z.string().min(2).max(200).describe("Where the buyer is looking, e.g. Rankin County"),
        agreement_start: day("Buyer agreement start date"),
        agreement_end: day("Buyer agreement end date"),
        buyers: z.array(buyer).min(1).max(6),
        team_id: id("reZEN team id, only if the owner says this is a team deal").optional(),
      },
      annotations: HINTS.add,
    },
    async ({ area, agreement_start, agreement_end, buyers, team_id }) =>
      run(async () => {
        if (agreement_end <= agreement_start) throw new RezenError("The agreement end date has to be after the start date.");
        const me = (await rezenGet("yenta", "users/me")) as { offices?: { id?: string }[] };
        const officeId = me?.offices?.[0]?.id;
        if (!officeId) throw new RezenError("reZEN didn't return my office, which a buyer record needs.");
        return rezenWrite("POST", "arrakis", "buyer-record", {
          json: {
            officeId,
            geographicInterest: area,
            bbaDates: { start: agreement_start, end: agreement_end },
            initialParticipants: buyers.map(buyerBody),
            ...(team_id ? { teamId: team_id } : {}),
          },
        });
      }),
  );

  server.registerTool(
    "update_buyer_record",
    {
      title: "Update a buyer record",
      description: "Change a buyer record's search area or buyer agreement dates. Send only what changes; dates go together.",
      inputSchema: {
        buyer_record_id: id("Buyer record id"),
        area: z.string().min(2).max(200).optional(),
        agreement_start: day("Buyer agreement start date").optional(),
        agreement_end: day("Buyer agreement end date").optional(),
      },
      annotations: HINTS.set,
    },
    async ({ buyer_record_id, area, agreement_start, agreement_end }) =>
      run(async () => {
        if (Boolean(agreement_start) !== Boolean(agreement_end)) throw new RezenError("Send both agreement dates, or neither.");
        if (!area && !agreement_start) throw new RezenError("Nothing to change.");
        await rezenWrite("PATCH", "arrakis", `buyer-record/${buyer_record_id}`, {
          json: { ...(area ? { geographicInterest: area } : {}), ...(agreement_start ? { bbaDates: { start: agreement_start, end: agreement_end } } : {}) },
        });
        return { status: "saved", buyer_record_id };
      }),
  );

  server.registerTool(
    "add_buyer_record_participant",
    {
      title: "Add a buyer to a buyer record",
      description: "Add one more buyer (a person outside Real) to a buyer record.",
      inputSchema: { buyer_record_id: id("Buyer record id"), buyer },
      annotations: HINTS.add,
    },
    async ({ buyer_record_id, buyer: b }) => run(() => rezenWrite("POST", "arrakis", `buyer-record/${buyer_record_id}/participant`, { json: buyerBody(b) })),
  );

  server.registerTool(
    "remove_buyer_record_participant",
    {
      title: "Remove someone from a buyer record",
      description: "Take one participant off a buyer record.",
      inputSchema: { buyer_record_id: id("Buyer record id"), participant_id: id("Participant id, from get_buyer_record") },
      annotations: HINTS.remove,
    },
    async ({ buyer_record_id, participant_id }) =>
      run(async () => {
        await rezenWrite("DELETE", "arrakis", `buyer-record/${buyer_record_id}/participant/${participant_id}`);
        return { status: "removed", buyer_record_id, participant_id };
      }),
  );

  server.registerTool(
    "start_draft_from_buyer_record",
    {
      title: "Start a transaction draft from a buyer record",
      description:
        "Start a transaction draft for a buyer record, once the buyer has a property under contract. Returns the new draft, to fill in with the draft tools. Nothing is submitted. Calling it twice may start two drafts.",
      inputSchema: { buyer_record_id: id("Buyer record id") },
      annotations: HINTS.add,
    },
    async ({ buyer_record_id }) => run(() => rezenWrite("POST", "arrakis", `buyer-record/${buyer_record_id}/build-transaction`)),
  );

  server.registerTool(
    "request_buyer_record_termination",
    {
      title: "Ask to terminate a buyer record",
      description: "Ask the brokerage to terminate a buyer record (end the buyer agreement in reZEN). The broker team sees the request. It can be withdrawn with cancel_buyer_record_termination while it's pending.",
      inputSchema: { buyer_record_id: id("Buyer record id"), reason: z.string().min(3).max(255), owner_confirmed: ownerConfirmed },
      annotations: HINTS.final,
    },
    async ({ buyer_record_id, reason }) =>
      run(async () => {
        await rezenWrite("PATCH", "arrakis", `buyer-record/${buyer_record_id}/request-termination`, { json: { reason } });
        return { status: "termination_requested", buyer_record_id };
      }),
  );

  server.registerTool(
    "cancel_buyer_record_termination",
    {
      title: "Withdraw a buyer record termination request",
      description: "Withdraw a pending request to terminate a buyer record.",
      inputSchema: { buyer_record_id: id("Buyer record id") },
      annotations: HINTS.set,
    },
    async ({ buyer_record_id }) =>
      run(async () => {
        await rezenWrite("PATCH", "arrakis", `buyer-record/${buyer_record_id}/cancel-termination-request`);
        return { status: "termination_request_cancelled", buyer_record_id };
      }),
  );

  // ---- Live transactions ----

  server.registerTool(
    "request_transaction_termination",
    {
      title: "Ask to terminate a listing or transaction",
      description:
        "Ask the brokerage to terminate a submitted listing or transaction. The broker team sees the request and this connector can't take it back. " +
        "Only call this after the owner named the exact deal and said to request termination.",
      inputSchema: { transaction_id: id("Transaction id"), owner_confirmed: ownerConfirmed },
      annotations: HINTS.final,
    },
    async ({ transaction_id }) =>
      run(async () => ({ status: "termination_requested", result: await rezenWrite("POST", "arrakis", `transactions/${transaction_id}/request-termination`) })),
  );

  // ---- Checklists ----

  server.registerTool(
    "set_checklist_item_complete",
    {
      title: "Mark a checklist item done or not done",
      description: "Mark one checklist item on a deal as complete, or back to not complete. reZEN decides whether my account is allowed to.",
      inputSchema: { checklist_item_id: id("Checklist item id, from get_checklist"), complete: z.boolean().default(true) },
      annotations: HINTS.set,
    },
    async ({ checklist_item_id, complete }) =>
      run(async () => {
        await rezenWrite("PUT", "sherlock", `checklists/checklist-items/${checklist_item_id}/complete`, { query: { isComplete: complete } });
        return { status: "saved", checklist_item_id, complete };
      }),
  );

  server.registerTool(
    "delete_checklist_item",
    {
      title: "Delete a checklist item",
      description: "Delete one checklist item from a deal's checklist, with anything attached to it. This can't be undone.",
      inputSchema: { checklist_item_id: id("Checklist item id"), owner_confirmed: ownerConfirmed },
      annotations: HINTS.remove,
    },
    async ({ checklist_item_id }) =>
      run(async () => {
        await rezenWrite("DELETE", "sherlock", `checklists/checklist-items/${checklist_item_id}`);
        return { status: "deleted", checklist_item_id };
      }),
  );

  server.registerTool(
    "delete_checklist_document",
    {
      title: "Delete a checklist document",
      description: "Delete one document from a checklist item. This can't be undone.",
      inputSchema: { document_id: id("Checklist document id"), owner_confirmed: ownerConfirmed },
      annotations: HINTS.remove,
    },
    async ({ document_id }) =>
      run(async () => {
        await rezenWrite("DELETE", "sherlock", `checklists/checklist-documents/${document_id}`);
        return { status: "deleted", document_id };
      }),
  );
}
