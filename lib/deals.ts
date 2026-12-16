import { myAgentId, rezenGet } from "./rezen.js";

/**
 * Compact views of deals. reZEN returns about 8,000 characters per deal in a list,
 * so a full page doesn't fit in one answer. Lists return these summaries by default.
 */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const amount = (v: unknown): number | null => (typeof obj(v).amount === "number" ? (obj(v).amount as number) : null);
const day = (ms: unknown): string | null => (typeof ms === "number" ? new Date(ms).toISOString().slice(0, 10) : null);

/** The date a deal closed: reZEN's closing date, else when it was marked closed, else the estimate. */
export function closeDate(t: Obj): string | null {
  return (t.closingDate as string) ?? day(t.closedAt) ?? (t.closingDateEstimated as string) ?? null;
}

export function summarizeDeal(raw: unknown, me?: string): Obj {
  const t = obj(raw);
  const mine = (Array.isArray(t.participants) ? t.participants : []).map(obj).find((p) => me && p.yentaUserId === me);
  const out: Obj = {
    id: t.id,
    code: t.code,
    address: obj(t.address).oneLine ?? ([obj(t.address).street, obj(t.address).city, obj(t.address).state, obj(t.address).zip].filter(Boolean).join(", ") || null),
    type: t.transactionType,
    listing: t.listing === true,
    property_type: t.propertyType,
    state: obj(t.lifecycleState).state ?? null,
    price: amount(t.price),
    gross_commission: amount(t.grossCommission),
    my_net_payout: amount(t.myNetPayout),
    currency: obj(t.price).currency ?? t.currency ?? null,
    closing_date: closeDate(t),
    listing_date: t.listingDate ?? undefined,
    listing_expiration_date: t.listingExpirationDate ?? undefined,
    mls_number: t.mlsNum ?? undefined,
    owner: obj(t.transactionOwner).name ?? null,
    my_role: mine?.participantRole,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** How many full deals are asked for at once at most; more wouldn't fit in one answer. */
export const FULL_PAGE_MAX = 5;

export type DealQuery = { kind: "transactions" | "listing-transactions"; group: string; page: number; page_size: number; search?: string; sort_by?: string; sort_direction?: string; detail: "summary" | "full" };

export async function listDeals(q: DealQuery): Promise<Obj> {
  const me = await myAgentId();
  const full = q.detail === "full";
  const size = full ? Math.min(q.page_size, FULL_PAGE_MAX) : q.page_size;
  const res = obj(
    await rezenGet("arrakis", `transactions/participant/${me}/${q.kind}/${q.group}`, {
      pageNumber: q.page,
      pageSize: size,
      searchText: q.search,
      sortBy: q.sort_by,
      sortDirection: q.sort_direction,
    }),
  );
  const key = Object.keys(res).find((k) => Array.isArray(res[k])) ?? "transactions";
  const items = (res[key] as unknown[] | undefined) ?? [];
  const notes: string[] = [];
  if (full && q.page_size > FULL_PAGE_MAX) notes.push(`Full detail comes ${FULL_PAGE_MAX} deals at a time, so page_size was lowered to ${FULL_PAGE_MAX}. Page numbers count in pages of ${FULL_PAGE_MAX}.`);
  if (res.hasNext) notes.push(`There are more. Ask for page ${q.page + 1} with the same page_size.`);
  return {
    page: res.pageNumber ?? q.page,
    page_size: size,
    returned: items.length,
    total: res.totalCount ?? null,
    has_more: res.hasNext === true,
    detail: q.detail,
    ...(notes.length ? { note: notes.join(" ") } : {}),
    deals: full ? items : items.map((t) => summarizeDeal(t, me)),
  };
}

const PAGE = 100;
const MAX_PAGES = 30;

/** Closed deals in a date range, totalled by type. Reads every page, so nothing is left out without saying so. */
export async function productionSummary(from: string, to: string, includeDeals: boolean): Promise<Obj> {
  const me = await myAgentId();
  const seen = new Set<unknown>();
  const deals: Obj[] = [];
  let total: unknown = null;
  let complete = false;
  let listingsSkipped = 0;
  let undated = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = obj(await rezenGet("arrakis", `transactions/participant/${me}/transactions/CLOSED`, { pageNumber: page, pageSize: PAGE }));
    const key = Object.keys(res).find((k) => Array.isArray(res[k])) ?? "transactions";
    const items = ((res[key] as unknown[] | undefined) ?? []).map(obj);
    total = res.totalCount ?? total;
    for (const t of items) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (t.listing === true) {
        listingsSkipped++;
        continue;
      }
      const d = closeDate(t);
      if (!d) {
        undated++;
        continue;
      }
      if (d >= from && d <= to) deals.push(summarizeDeal(t, me));
    }
    if (!res.hasNext || items.length === 0) {
      complete = true;
      break;
    }
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const blank = () => ({ deals: 0, volume: 0, gross_commission: 0, my_net_payout: 0 });
  const byType: Record<string, ReturnType<typeof blank>> = {};
  const all = blank();
  for (const d of deals) {
    const row = (byType[String(d.type ?? "UNKNOWN")] ??= blank());
    for (const r of [row, all]) {
      r.deals++;
      r.volume = round(r.volume + ((d.price as number) ?? 0));
      r.gross_commission = round(r.gross_commission + ((d.gross_commission as number) ?? 0));
      r.my_net_payout = round(r.my_net_payout + ((d.my_net_payout as number) ?? 0));
    }
  }
  deals.sort((a, b) => String(a.closing_date).localeCompare(String(b.closing_date)));
  const notes = [
    "Counted by closing date. Gross commission is for the whole deal, before splits. my_net_payout is what reZEN shows as my own payout.",
    "On a referral, reZEN stores the referral fee as the price, so referral volume isn't sale volume.",
  ];
  if (!complete) notes.push(`Stopped after ${MAX_PAGES * PAGE} closed deals. Older ones weren't read, so totals may be low.`);
  if (undated) notes.push(`${undated} closed deal(s) had no closing date and weren't counted.`);
  if (listingsSkipped) notes.push(`${listingsSkipped} closed listing record(s) were skipped so a sale isn't counted twice.`);
  return {
    from,
    to,
    complete,
    closed_deals_read: seen.size,
    closed_deals_in_rezen: total,
    totals: all,
    by_type: byType,
    notes,
    ...(includeDeals ? { deals } : {}),
  };
}

/** A short view of a draft. Full drafts are about 2,000 characters each even when empty. */
export function summarizeDraft(raw: unknown): Obj {
  const d = obj(raw);
  const names = (list: unknown) => (Array.isArray(list) ? list : []).map(obj).map((p) => [p.firstName, p.lastName].filter(Boolean).join(" ") || p.companyName).filter(Boolean);
  const out: Obj = {
    id: d.id,
    type: d.builderType,
    address: obj(d.address).oneLine ?? ([obj(d.address).street, obj(d.address).city].filter(Boolean).join(", ") || null),
    price: amount(d.salePrice),
    sellers: names(d.sellers),
    buyers: names(d.buyers),
    listing_date: d.listingDate ?? undefined,
    closing_date: d.estimatedClosingDate ?? undefined,
    created: day(d.createdAt),
    updated: day(d.updatedAt),
    empty: !d.address && !d.salePrice && !names(d.sellers).length && !names(d.buyers).length,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Deals in progress and recently closed, as summaries. */
export async function currentDeals(): Promise<Obj> {
  const me = await myAgentId();
  const res = obj(await rezenGet("arrakis", `transactions/participant/${me}/current`));
  const out: Obj = {};
  for (const [k, v] of Object.entries(res)) out[k] = Array.isArray(v) ? v.map((t) => summarizeDeal(t, me)) : v;
  return out;
}
