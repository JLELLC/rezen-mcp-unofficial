import { rezenApiKey, riskyToolEnabled, writesEnabled } from "./config.js";

/**
 * Minimal client for the reZEN API. Read-only unless write tools are switched on.
 *
 * reZEN is split across a few services that share one API key, sent in the
 * X-API-KEY header. Endpoint paths follow the community "rezen" Python client
 * (https://theperrygroup.github.io/rezen) and Real's own API docs
 * (bolt.therealbrokerage.com/api/docs, behind a reZEN sign-in).
 *
 * It sends GET requests, plus the short, fixed list of write requests in WRITE_ROUTES
 * below. Nothing else can be written. With REZEN_WRITE_ENABLED=false it only sends GET.
 */

export const SERVICES = {
  arrakis: "https://arrakis.therealbrokerage.com/api/v1", // transactions, listings, revenue share
  yenta: "https://yenta.therealbrokerage.com/api/v1", // users, agents, network, teams, directory
  sherlock: "https://sherlock.therealbrokerage.com/api/v1", // checklists and their documents
  keymaker: "https://keymaker.therealbrokerage.com/api/v1", // auth and API key metadata
} as const;

export type Service = keyof typeof SERVICES;

export class RezenError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export type Query = Record<string, string | number | boolean | string[] | undefined | null>;

function buildUrl(service: Service, path: string, query?: Query): string {
  const clean = path.replace(/^\/+/, "");
  if (clean.includes("..") || /[?#]/.test(clean) || /^[a-z]+:/i.test(clean)) {
    throw new RezenError("Path must be a plain reZEN API path, with any filters passed as query.");
  }
  const url = new URL(`${SERVICES[service]}/${clean}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, String(item)));
    else url.searchParams.set(k, String(v));
  }
  return url.toString();
}

export function rezenGet(service: Service, path: string, query?: Query): Promise<unknown> {
  return request("GET", service, path, query);
}

type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const route = (method: WriteMethod, service: Service, path: string, what: string) => ({
  method,
  service,
  what,
  path: new RegExp(`^${path.replace(/\{id\}/g, ID)}$`, "i"),
});

/**
 * Every write this connector can send. Anything not on this list is refused,
 * whatever a tool or a chat asks for. Each write tool uses exactly one of these.
 * Routes marked risky are refused if the host hid that tool (REZEN_RISKY_TOOLS), and need
 * a person's approval on the /confirm page every time. See lib/confirm.ts.
 */
export const WRITE_ROUTES: { method: WriteMethod; service: Service; path: RegExp; what: string; risky?: string }[] = [
  // Drafts (reZEN's "transaction builder")
  route("POST", "arrakis", "transaction-builder", "start a listing draft"),
  route("POST", "arrakis", "transaction-builder/{id}/transaction-to-builder", "start a draft from a transaction"),
  route("PUT", "arrakis", "transaction-builder/{id}/location-info", "set a draft's property"),
  route("PUT", "arrakis", "transaction-builder/{id}/price-date-info", "set a draft's price, dates and commission"),
  route("PUT", "arrakis", "transaction-builder/{id}/seller", "add a seller to a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/seller/{id}", "update a seller on a draft"),
  route("DELETE", "arrakis", "transaction-builder/{id}/seller/{id}", "remove a seller from a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/buyer", "add a buyer to a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/buyer/{id}", "update a buyer on a draft"),
  route("DELETE", "arrakis", "transaction-builder/{id}/buyer/{id}", "remove a buyer from a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/owner-info", "set a draft's owner agent and office"),
  route("PUT", "arrakis", "transaction-builder/{id}/co-agent", "add a co-agent to a draft"),
  route("DELETE", "arrakis", "transaction-builder/{id}/co-agent/{id}", "remove a co-agent from a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/commission-info", "set how agents split the commission on a draft"),
  route("PUT", "arrakis", "transaction-builder/{id}/title", "set a draft's title company contact"),
  route("PUT", "arrakis", "transaction-builder/{id}/personal-deal-info", "mark a draft as a personal deal"),
  route("PUT", "arrakis", "transaction-builder/{id}/commission-payer", "set who pays the commission on a draft"),
  route("POST", "arrakis", "transaction-builder/{id}/transaction-coordinator/{id}", "add a transaction coordinator to a draft"),
  route("POST", "arrakis", "transaction-builder/{id}/submit", "submit a draft"),
  route("DELETE", "arrakis", "transaction-builder/{id}", "delete a draft"),
  // Buyer records
  route("POST", "arrakis", "buyer-record", "create a buyer record"),
  route("PATCH", "arrakis", "buyer-record/{id}", "update a buyer record"),
  route("POST", "arrakis", "buyer-record/{id}/participant", "add a participant to a buyer record"),
  route("DELETE", "arrakis", "buyer-record/{id}/participant/{id}", "remove a participant from a buyer record"),
  route("POST", "arrakis", "buyer-record/{id}/build-transaction", "start a draft from a buyer record"),
  route("PATCH", "arrakis", "buyer-record/{id}/request-termination", "ask to terminate a buyer record"),
  route("PATCH", "arrakis", "buyer-record/{id}/cancel-termination-request", "cancel a buyer record termination request"),
  // Live transactions
  route("POST", "arrakis", "transactions/{id}/request-termination", "ask to terminate a transaction"),
  // Risky: money and keys. Off unless the named tool is switched on, and a person approves each use.
  { ...route("PUT", "arrakis", "transactions/{id}/payouts", "change who is paid what on a transaction"), risky: "set_transaction_payouts" },
  // Checklists
  route("PUT", "sherlock", "checklists/checklist-items/{id}/complete", "mark a checklist item done or not done"),
  route("DELETE", "sherlock", "checklists/checklist-items/{id}", "delete a checklist item"),
  route("DELETE", "sherlock", "checklists/checklist-documents/{id}", "delete a checklist document"),
];

/** Send one of the allowed write requests. Refuses when writes are off or the route isn't on the list. */
export async function rezenWrite(
  method: WriteMethod,
  service: Service,
  path: string,
  opts: { query?: Query; json?: unknown; form?: Record<string, string> } = {},
): Promise<unknown> {
  if (!writesEnabled()) {
    throw new RezenError("Write tools are switched off for this connector by whoever hosts it (REZEN_WRITE_ENABLED=false).");
  }
  const clean = path.replace(/^\/+/, "");
  const hit = WRITE_ROUTES.find((r) => r.method === method && r.service === service && r.path.test(clean));
  if (!hit) throw new RezenError(`This connector isn't allowed to send ${method} ${service}/${clean}.`);
  if (hit.risky && !riskyToolEnabled(hit.risky)) {
    throw new RezenError(`${hit.risky} is switched off for this connector by whoever hosts it (REZEN_RISKY_TOOLS).`);
  }
  // The builder endpoint also starts buyer-side transactions. This connector only starts listings.
  if (method === "POST" && clean === "transaction-builder" && opts.query?.type !== "LISTING") {
    throw new RezenError("This connector can only start listing drafts.");
  }
  return request(method, service, clean, opts.query, opts.json, opts.form);
}

async function request(method: "GET" | WriteMethod, service: Service, path: string, query?: Query, json?: unknown, form?: Record<string, string>): Promise<unknown> {
  const url = buildUrl(service, path, query);
  const shown = `${service}/${path.replace(/^\/+/, "")}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  const headers: Record<string, string> = { "X-API-KEY": rezenApiKey(), Accept: "application/json" };
  if (json !== undefined) headers["Content-Type"] = "application/json";
  // A few reZEN endpoints take a form instead of JSON. fetch sets the multipart header itself.
  let formBody: FormData | undefined;
  if (form) {
    formBody = new FormData();
    for (const [k, v] of Object.entries(form)) formBody.append(k, v);
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: formBody ?? (json !== undefined ? JSON.stringify(json) : undefined),
      signal: ctrl.signal,
    });
  } catch (e) {
    const timedOut = (e as Error).name === "AbortError";
    const unsure = method !== "GET" ? " The change may or may not have gone through, so check the draft before trying again." : "";
    throw new RezenError(`Could not reach reZEN (${service}): ${timedOut ? "timed out" : "network error"}.${unsure}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* keep as text */
  }

  const logPath = shown.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "{id}");
  if (method !== "GET") console.log(`rezen: ${method} ${logPath} -> ${res.status}`);
  if (!res.ok) {
    if (method === "GET") console.log(`rezen: ${res.status} from ${logPath}`);
    const detail =
      typeof data === "object" && data && "message" in data
        ? String((data as { message: unknown }).message)
        : typeof data === "string"
          ? data.slice(0, 300)
          : "";
    const hint =
      res.status === 401
        ? " Real doesn't let this API key do that, or the key is wrong, revoked or expired. If whoami still works, the key is fine and this is simply off limits."
        : res.status === 403
          ? method === "GET"
            ? " This key isn't allowed to see that."
            : " This key isn't allowed to do that."
          : res.status === 404
            ? " Not found, or this endpoint path is wrong."
            : "";
    throw new RezenError(`reZEN returned ${res.status} for ${method === "GET" ? "" : `${method} `}${shown}.${hint}${detail ? ` Detail: ${detail}` : ""}`, res.status);
  }
  return data;
}

/** The signed-in agent's reZEN (yenta) user id, cached for the life of the function instance. */
let cachedMe: { id: string; at: number } | null = null;
export async function myAgentId(): Promise<string> {
  if (cachedMe && Date.now() - cachedMe.at < 10 * 60_000) return cachedMe.id;
  const me = (await rezenGet("yenta", "users/me")) as { id?: string };
  if (!me?.id) throw new RezenError("reZEN did not return an id for the key's user.");
  cachedMe = { id: me.id, at: Date.now() };
  return me.id;
}

export { redact as stripSecrets } from "./redact.js";
