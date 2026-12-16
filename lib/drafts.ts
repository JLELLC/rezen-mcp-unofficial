import { z } from "zod";
import { myAgentId, rezenGet, rezenWrite, RezenError } from "./rezen.js";

/**
 * Drafts in reZEN.
 *
 * reZEN creates listings and transactions through its "transaction builder": you
 * start an empty draft, fill it in one section at a time, then submit it. A draft
 * is private to you and can be deleted. A submitted one is a real brokerage record.
 *
 * The request shapes here follow the community "rezen" Python client
 * (https://theperrygroup.github.io/rezen), checked where possible against what
 * reZEN returns for existing listings. See "Write tools" in the README for what
 * has and hasn't been confirmed against the live API.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** reZEN wants the state spelled out in capitals with underscores, e.g. MISSISSIPPI or NEW_YORK. */
const STATES: Record<string, string> = {
  AL: "ALABAMA", AK: "ALASKA", AZ: "ARIZONA", AR: "ARKANSAS", CA: "CALIFORNIA", CO: "COLORADO", CT: "CONNECTICUT",
  DE: "DELAWARE", DC: "DISTRICT_OF_COLUMBIA", FL: "FLORIDA", GA: "GEORGIA", HI: "HAWAII", ID: "IDAHO", IL: "ILLINOIS",
  IN: "INDIANA", IA: "IOWA", KS: "KANSAS", KY: "KENTUCKY", LA: "LOUISIANA", ME: "MAINE", MD: "MARYLAND",
  MA: "MASSACHUSETTS", MI: "MICHIGAN", MN: "MINNESOTA", MS: "MISSISSIPPI", MO: "MISSOURI", MT: "MONTANA",
  NE: "NEBRASKA", NV: "NEVADA", NH: "NEW_HAMPSHIRE", NJ: "NEW_JERSEY", NM: "NEW_MEXICO", NY: "NEW_YORK",
  NC: "NORTH_CAROLINA", ND: "NORTH_DAKOTA", OH: "OHIO", OK: "OKLAHOMA", OR: "OREGON", PA: "PENNSYLVANIA",
  RI: "RHODE_ISLAND", SC: "SOUTH_CAROLINA", SD: "SOUTH_DAKOTA", TN: "TENNESSEE", TX: "TEXAS", UT: "UTAH",
  VT: "VERMONT", VA: "VIRGINIA", WA: "WASHINGTON", WV: "WEST_VIRGINIA", WI: "WISCONSIN", WY: "WYOMING",
};
const STATE_NAMES = new Set(Object.values(STATES));

export function stateName(input: string): string {
  const t = input.trim();
  const byCode = STATES[t.toUpperCase()];
  if (byCode) return byCode;
  const name = t.toUpperCase().replace(/[\s-]+/g, "_");
  if (STATE_NAMES.has(name)) return name;
  throw new RezenError(`"${input}" isn't a US state this connector knows. Use the two-letter code, like MS.`);
}

/** US numbers go to reZEN as 1(601) 555-1234. Anything else is passed along as typed. */
export function phoneForRezen(input: string): string {
  const digits = input.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (ten.length !== 10) return input.trim();
  return `1(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

const date = (what: string) => z.string().regex(DATE, "Use YYYY-MM-DD").describe(`${what}, as YYYY-MM-DD`);

export const propertySchema = z.object({
  street: z.string().min(3).max(120).describe("Street address of the property, e.g. 100 Main St"),
  unit: z.string().max(30).optional().describe("Unit or apartment number, if any"),
  city: z.string().min(1).max(80),
  state: z.string().min(2).max(30).describe("Two-letter state code, e.g. MS"),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/, "Use a 5 digit ZIP"),
  county: z.string().min(1).max(80).describe("County the property is in, e.g. Rankin"),
  year_built: z.number().int().min(1700).max(2100).describe("Year the home was built"),
  mls_number: z.string().min(1).max(40).describe("MLS number. reZEN asks for one, so if the listing isn't in the MLS yet, ask the owner what to enter."),
});

const priceFields = {
  price: z.number().positive().max(1_000_000_000).describe("Price in dollars: the list price for a listing, the sale price for a transaction"),
  listing_commission_percent: z.number().min(0).max(100).describe("Listing side commission as a percent of the price: 3 means 3%"),
  buyer_agent_commission_percent: z.number().min(0).max(100).describe("Buyer's agent commission as a percent: 2.5 means 2.5%. Use 0 if there is none."),
  property_type: z.enum(["RESIDENTIAL", "COMMERCIAL", "LAND_LOT", "OTHER"]).default("RESIDENTIAL"),
};

/** Price section for any draft. */
export const priceSchema = z.object({
  side: z.enum(["SELLER", "BUYER"]).describe("Who the agent represents on this draft"),
  ...priceFields,
  listing_date: date("Date the listing agreement starts (listings)").optional(),
  listing_expiration_date: date("Date the listing agreement expires (listings)").optional(),
  acceptance_date: date("Date the offer was accepted (transactions)").optional(),
  closing_date: date("Expected closing date (transactions)").optional(),
});

/** Price section for a new listing: always the seller's side, and both listing dates are needed. */
export const pricingSchema = z.object({
  list_price: priceFields.price.describe("List price in dollars"),
  listing_date: date("Date the listing agreement starts"),
  listing_expiration_date: date("Date the listing agreement expires"),
  listing_commission_percent: priceFields.listing_commission_percent,
  buyer_agent_commission_percent: priceFields.buyer_agent_commission_percent,
  property_type: priceFields.property_type,
});

export const personSchema = z
  .object({
    first_name: z.string().max(60).optional(),
    last_name: z.string().max(60).optional(),
    company_name: z.string().max(120).optional().describe("If this is a company, trust or estate"),
    email: z.string().email().max(120),
    phone: z.string().max(30).optional().describe("Phone number"),
    address: z.string().max(200).optional().describe("Mailing address, if it should be on the record"),
  })
  .refine((s) => (s.first_name && s.last_name) || s.company_name, "Give a first and last name, or a company name");
export const sellerSchema = personSchema;

export const coAgentSchema = z.object({
  agent_id: z.string().regex(UUID).describe("The co-agent's reZEN id (find it with search_agents)"),
  split_percent: z.number().min(0).max(100).describe("This agent's share of the agent commission, as a percent. The owner agent gets the rest."),
});

export const agentsSchema = z.object({
  co_agents: z
    .array(coAgentSchema)
    .max(5)
    .default([])
    .describe("Other Real agents to put on the listing. Only agents the owner asked for by name. Leave empty otherwise: nobody is added by default."),
  team_id: z.string().regex(UUID).optional().describe("reZEN team id for the listing. Only needed if I'm on more than one team."),
});

export type Property = z.infer<typeof propertySchema>;
export type Pricing = z.infer<typeof pricingSchema>;
export type Price = z.infer<typeof priceSchema>;
export type Seller = z.infer<typeof personSchema>;
export type Agents = z.infer<typeof agentsSchema>;

const percent = (p: number) => ({ commissionPercent: p, percentEnabled: true, negativeOrEmpty: p <= 0 });

export function locationBody(p: Property) {
  return {
    street: p.street.trim(),
    ...(p.unit ? { unit: p.unit.trim() } : {}),
    city: p.city.trim(),
    state: stateName(p.state),
    zip: p.zip,
    county: p.county.trim(),
    yearBuilt: p.year_built,
    mlsNumber: p.mls_number.trim(),
  };
}

export function priceBody(p: Price) {
  if (p.listing_date && p.listing_expiration_date && p.listing_expiration_date <= p.listing_date) {
    throw new RezenError("The listing expiration date has to be after the listing date.");
  }
  if (p.acceptance_date && p.closing_date && p.closing_date < p.acceptance_date) {
    throw new RezenError("The closing date can't be before the acceptance date.");
  }
  return {
    dealType: "SALE",
    propertyType: p.property_type,
    representationType: p.side,
    salePrice: { amount: p.price, currency: "USD" },
    listingCommission: percent(p.listing_commission_percent),
    saleCommission: percent(p.buyer_agent_commission_percent),
    ...(p.listing_date ? { listingDate: p.listing_date } : {}),
    ...(p.listing_expiration_date ? { listingExpirationDate: p.listing_expiration_date } : {}),
    ...(p.acceptance_date ? { acceptanceDate: p.acceptance_date } : {}),
    ...(p.closing_date ? { closingDate: p.closing_date } : {}),
  };
}

const listingPrice = (p: Pricing): Price => ({
  side: "SELLER",
  price: p.list_price,
  listing_date: p.listing_date,
  listing_expiration_date: p.listing_expiration_date,
  listing_commission_percent: p.listing_commission_percent,
  buyer_agent_commission_percent: p.buyer_agent_commission_percent,
  property_type: p.property_type,
});

export function personBody(s: Seller) {
  return {
    ...(s.first_name ? { firstName: s.first_name.trim() } : {}),
    ...(s.last_name ? { lastName: s.last_name.trim() } : {}),
    ...(s.company_name ? { companyName: s.company_name.trim() } : {}),
    email: s.email.trim(),
    ...(s.phone ? { phoneNumber: phoneForRezen(s.phone) } : {}),
    ...(s.address ? { address: s.address.trim() } : {}),
  };
}

type Rec = Record<string, unknown>;
const asList = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : v && typeof v === "object" ? [v as Rec] : []);

/** The agents on a draft, with the participant ids reZEN gave them. */
export function draftAgents(draft: unknown): { owners: Rec[]; coAgents: Rec[] } {
  const info = ((draft as Rec)?.agentsInfo ?? {}) as Rec;
  return { owners: asList(info.ownerAgent), coAgents: asList(info.coAgents) };
}

/** Commission split rows for reZEN: co-agents get what they were given, the owner gets the rest. */
export function splitsBody(draft: unknown, ownerAgentId: string, coAgents: Agents["co_agents"]) {
  const { owners, coAgents: onDraft } = draftAgents(draft);
  const owner = owners.find((a) => a.agentId === ownerAgentId) ?? owners[0];
  if (!owner?.id) throw new RezenError("reZEN didn't list the listing agent on the draft, so the commission split can't be set.");
  const given = coAgents.reduce((sum, c) => sum + c.split_percent, 0);
  if (given > 100) throw new RezenError("The co-agent splits add up to more than 100%.");
  const rows = [{ participantId: owner.id, commission: percent(Math.round((100 - given) * 1000) / 1000) }];
  for (const c of coAgents) {
    const match = onDraft.find((a) => a.agentId === c.agent_id);
    if (!match?.id) throw new RezenError(`reZEN didn't list co-agent ${c.agent_id} on the draft, so the commission split can't be set.`);
    rows.push({ participantId: match.id, commission: percent(c.split_percent) });
  }
  return rows;
}

/**
 * Agents reZEN shows on a draft that nobody asked for. This connector never adds an
 * agent on its own, so anyone listed here was put there by reZEN (team rules are the
 * usual reason). It's reported, never hidden and never removed automatically.
 */
export function agentsAddedByRezen(draft: unknown, expectedAgentIds: string[]): Rec[] {
  const expected = new Set(expectedAgentIds.map((x) => x.toLowerCase()));
  const { owners, coAgents } = draftAgents(draft);
  return [...owners, ...coAgents].filter((a) => typeof a.agentId === "string" && !expected.has(a.agentId.toLowerCase()));
}

export const builderPath = (id: string, rest = "") => `transaction-builder/${id}${rest}`;

export function getDraft(id: string): Promise<unknown> {
  return rezenGet("arrakis", builderPath(id));
}

export type DraftType = "LISTING" | "TRANSACTION";

export async function listDrafts(type: DraftType = "LISTING"): Promise<{ results: Rec[]; hasNext: boolean }> {
  const page = (await rezenGet("arrakis", "transaction-builder/paged", {
    limit: 100,
    from: 0,
    yentaId: await myAgentId(),
    type,
  })) as { results?: Rec[]; hasNext?: boolean };
  return { results: Array.isArray(page?.results) ? page.results : [], hasNext: Boolean(page?.hasNext) };
}

const has = (rows: Rec[], id: string) => rows.some((d) => String(d.id ?? "").toLowerCase() === id.toLowerCase());

/** Before changing, submitting or deleting anything, make sure the id is one of my own drafts. */
export async function assertMyDraft(id: string, only?: DraftType): Promise<void> {
  if (!UUID.test(id)) throw new RezenError("That isn't a draft id.");
  for (const type of only ? [only] : (["LISTING", "TRANSACTION"] as const)) {
    if (has((await listDrafts(type)).results, id)) return;
  }
  throw new RezenError(`That id isn't one of my ${only === "LISTING" ? "listing " : ""}drafts in reZEN, so this connector won't touch it. Use list_drafts to see them.`);
}

/**
 * Set me as the draft's owner agent. The team is only what the caller chose, or my
 * one team if I'm on exactly one. On several teams it stops and asks rather than pick.
 */
export async function setOwnerAgent(id: string, side: "SELLER" | "BUYER", teamId?: string): Promise<{ agentId: string; teamId: string | null; teamNote: string }> {
  const me = (await rezenGet("yenta", "users/me")) as { id?: string; offices?: Rec[]; teams?: Rec[] };
  const officeId = me?.offices?.[0]?.id;
  if (!me?.id || !officeId) throw new RezenError("reZEN didn't return my agent id and office, which a draft needs.");
  const teams = Array.isArray(me.teams) ? me.teams : [];
  let team = teamId ?? null;
  let teamNote = teamId ? "Used the team id that was passed in." : "No team: I'm not on one in reZEN.";
  if (!team && teams.length === 1 && typeof teams[0].id === "string") {
    team = teams[0].id;
    teamNote = `Used my only reZEN team (${String(teams[0].name ?? team)}). reZEN may add that team's leader to the draft under the team's rules.`;
  } else if (!team && teams.length > 1) {
    throw new RezenError(`I'm on ${teams.length} reZEN teams (${teams.map((t) => `${String(t.name ?? "?")}: ${String(t.id)}`).join("; ")}). Ask the owner which one this is for and pass team_id.`);
  }
  await rezenWrite("PUT", "arrakis", builderPath(id, "/owner-info"), {
    json: { ownerAgent: { agentId: me.id, role: side === "SELLER" ? "SELLERS_AGENT" : "BUYERS_AGENT" }, officeId, ...(team ? { teamId: team } : {}) },
  });
  return { agentId: me.id, teamId: team, teamNote };
}

export type Step = { step: string; ok: boolean; error?: string };

/** Run the sections in order and stop at the first one reZEN refuses. Each section is one small request. */
async function runSteps(steps: [string, () => Promise<unknown>][], deadline: number): Promise<{ done: Step[]; failed: boolean }> {
  const done: Step[] = [];
  for (const [step, fn] of steps) {
    if (Date.now() > deadline) {
      done.push({ step, ok: false, error: "Ran out of time before this step. Nothing was sent for it." });
      return { done, failed: true };
    }
    try {
      await fn();
      done.push({ step, ok: true });
    } catch (e) {
      done.push({ step, ok: false, error: e instanceof RezenError ? e.message : `Unexpected error: ${(e as Error)?.message ?? String(e)}` });
      return { done, failed: true };
    }
  }
  return { done, failed: false };
}

export type Sections = { property?: Property; pricing?: Pricing; sellers?: Seller[]; agents?: Agents };

function sectionSteps(id: string, s: Sections, notes: string[] = []): [string, () => Promise<unknown>][] {
  const steps: [string, () => Promise<unknown>][] = [];
  if (s.property) {
    const body = locationBody(s.property);
    steps.push(["property address", () => rezenWrite("PUT", "arrakis", builderPath(id, "/location-info"), { json: body })]);
  }
  if (s.pricing) {
    const body = priceBody(listingPrice(s.pricing));
    steps.push(["price, dates and commission", () => rezenWrite("PUT", "arrakis", builderPath(id, "/price-date-info"), { json: body })]);
  }
  (s.sellers ?? []).forEach((seller, i) => {
    const body = personBody(seller);
    steps.push([`seller ${i + 1}`, () => rezenWrite("PUT", "arrakis", builderPath(id, "/seller"), { json: body })]);
  });
  if (s.agents) {
    const agents = s.agents;
    steps.push([
      "listing agent and office",
      async () => {
        notes.push((await setOwnerAgent(id, "SELLER", agents.team_id)).teamNote);
      },
    ]);
    for (const c of agents.co_agents) {
      steps.push([
        `co-agent ${c.agent_id}`,
        async () => {
          // Don't add the same agent twice if this section is run again.
          if (draftAgents(await getDraft(id)).coAgents.some((a) => a.agentId === c.agent_id)) return;
          await rezenWrite("PUT", "arrakis", builderPath(id, "/co-agent"), { json: { agentId: c.agent_id, role: "SELLERS_AGENT", receivesInvoice: false } });
        },
      ]);
    }
    steps.push([
      "commission split between agents",
      async () => {
        const body = splitsBody(await getDraft(id), await myAgentId(), agents.co_agents);
        await rezenWrite("PUT", "arrakis", builderPath(id, "/commission-info"), { json: body });
      },
    ]);
  }
  return steps;
}

export type DraftResult = {
  status: "draft_ready" | "incomplete";
  draft_id: string | null;
  steps: Step[];
  notes?: string[];
  agents_added_by_rezen?: unknown[];
  next: string;
  draft?: unknown;
};

const TIME_BUDGET_MS = 50_000;

async function finish(id: string, done: Step[], failed: boolean, notes: string[], coAgentIds: string[]): Promise<DraftResult> {
  let draft: unknown;
  let extra: Rec[] = [];
  try {
    draft = await getDraft(id);
    extra = agentsAddedByRezen(draft, [await myAgentId(), ...coAgentIds]);
  } catch {
    /* the steps already say what happened */
  }
  if (extra.length) {
    notes.push(
      "reZEN put agents on this draft that weren't asked for (see agents_added_by_rezen). This connector didn't add them and hasn't removed them. " +
        "Tell the owner, and don't submit until they say whether those agents should stay.",
    );
  }
  return {
    status: failed ? "incomplete" : "draft_ready",
    draft_id: id,
    steps: done,
    ...(notes.length ? { notes } : {}),
    ...(extra.length ? { agents_added_by_rezen: extra } : {}),
    next: failed
      ? "The draft exists in reZEN but isn't complete. Fix what the failed step says and finish it with the single-step draft tools (set_draft_property, set_draft_price_and_dates, add_draft_seller, set_draft_owner_agent and so on), or remove it with delete_draft. Nothing has been submitted."
      : "This is a private draft. Nothing has been submitted. Show the owner the draft below, including the commission numbers as reZEN stored them, and only call submit_draft after they say to submit it.",
    draft,
  };
}

export async function createListingDraft(input: Required<Pick<Sections, "property" | "pricing" | "sellers">> & { agents: Agents }): Promise<DraftResult> {
  const deadline = Date.now() + TIME_BUDGET_MS;
  // Build every request body first, so a bad state or date stops us before anything is created.
  sectionSteps("00000000-0000-0000-0000-000000000000", input);

  let id: string;
  try {
    const made = await rezenWrite("POST", "arrakis", "transaction-builder", { query: { type: "LISTING" } });
    id = String(typeof made === "object" && made ? ((made as Rec).id ?? (made as Rec).message ?? "") : made).replace(/"/g, "").trim();
    if (!UUID.test(id)) throw new RezenError("reZEN didn't return an id for the new draft.");
  } catch (e) {
    return {
      status: "incomplete",
      draft_id: null,
      steps: [{ step: "start draft", ok: false, error: e instanceof RezenError ? e.message : String(e) }],
      next: "No draft id came back. Check list_drafts before trying again, in case reZEN made an empty one.",
    };
  }
  const notes: string[] = [];
  const { done, failed } = await runSteps(sectionSteps(id, input, notes), deadline);
  return finish(id, [{ step: "start draft", ok: true }, ...done], failed, notes, input.agents.co_agents.map((c) => c.agent_id));
}

/**
 * Run one change that touches a draft's agents, then say whether reZEN put anyone on
 * the draft besides the agents who were already there and the ones just asked for.
 */
export async function watchAgents(id: string, asked: string[], change: () => Promise<unknown>): Promise<{ draft: unknown; notes: string[]; agents_added_by_rezen?: unknown[] }> {
  const before = draftAgents(await getDraft(id));
  const known = [...before.owners, ...before.coAgents].map((a) => String(a.agentId ?? "")).filter(Boolean);
  const notes: string[] = [];
  const out = await change();
  if (typeof out === "string") notes.push(out);
  const draft = await getDraft(id);
  const extra = agentsAddedByRezen(draft, [...known, ...asked]);
  if (extra.length) {
    notes.push(
      "reZEN put agents on this draft that weren't asked for (see agents_added_by_rezen). This connector didn't add them and hasn't removed them. " +
        "Tell the owner, and don't submit until they say whether those agents should stay.",
    );
  }
  return { draft, notes, ...(extra.length ? { agents_added_by_rezen: extra } : {}) };
}

/** Commission split rows from agent ids, using the participant ids reZEN gave each agent on the draft. */
export function splitsFromAgents(draft: unknown, splits: { agent_id: string; percent: number }[]) {
  const total = splits.reduce((sum, x) => sum + x.percent, 0);
  if (Math.abs(total - 100) > 0.01) throw new RezenError(`The splits add up to ${total}%, not 100%.`);
  const { owners, coAgents } = draftAgents(draft);
  const onDraft = [...owners, ...coAgents];
  return splits.map((x) => {
    const match = onDraft.find((a) => String(a.agentId ?? "").toLowerCase() === x.agent_id.toLowerCase());
    if (!match?.id) throw new RezenError(`Agent ${x.agent_id} isn't on this draft. Add them first, or leave them out of the split.`);
    return { participantId: match.id, commission: percent(x.percent) };
  });
}
