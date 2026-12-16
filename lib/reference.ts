import { rezenApiKey } from "./config.js";
import { RezenError, SERVICES, type Service } from "./rezen.js";

/**
 * Real's own API reference, read live from each reZEN service (its OpenAPI file).
 * This is how to find the exact path and request format for something that has no
 * tool yet. It only reads documentation: it never touches account data.
 */

type Obj = Record<string, any>;
const SPEC_PATHS = ["/v3/api-docs", "/api/v1/v3/api-docs", "/v2/api-docs"];
const METHODS = ["get", "post", "put", "patch", "delete"];
const cache = new Map<string, Obj>();

/** A reZEN service name: one of the four this connector uses, or another Real service by its subdomain. */
export function referenceHost(service: string): string {
  if (service in SERVICES) return new URL(SERVICES[service as Service]).origin;
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(service)) throw new RezenError("Service must be a plain name such as arrakis or yenta.");
  return `https://${service}.therealbrokerage.com`;
}

async function loadSpec(service: string): Promise<Obj> {
  const hit = cache.get(service);
  if (hit) return hit;
  const host = referenceHost(service);
  // The key only ever goes to the four services this connector already uses.
  const headers: Record<string, string> = { Accept: "application/json", ...(service in SERVICES ? { "X-API-KEY": rezenApiKey() } : {}) };
  const tried: string[] = [];
  for (const p of SPEC_PATHS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(`${host}${p}`, { headers, signal: ctrl.signal });
      tried.push(`${p}: ${res.status}`);
      if (!res.ok) continue;
      const spec = (await res.json()) as Obj;
      if (spec && typeof spec.paths === "object") {
        cache.set(service, spec);
        return spec;
      }
    } catch (e) {
      tried.push(`${p}: ${(e as Error).name === "AbortError" ? "timed out" : "no answer"}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new RezenError(`Couldn't read the API reference for ${service} (${tried.join(", ")}). The service name may be wrong, or Real doesn't share this reference with an API key.`);
}

/** Flattens a schema into something short and readable, following $ref up to a few levels. */
function shape(spec: Obj, schema: Obj | undefined, depth = 0, seen: string[] = []): unknown {
  if (!schema) return undefined;
  if (schema.$ref) {
    const name = String(schema.$ref).split("/").pop()!;
    if (seen.includes(name) || depth > 4) return `<${name}>`;
    return shape(spec, spec.components?.schemas?.[name] ?? spec.definitions?.[name], depth, [...seen, name]);
  }
  const many = schema.allOf ?? schema.oneOf ?? schema.anyOf;
  if (many) {
    const parts = (many as Obj[]).map((s) => shape(spec, s, depth, seen));
    return schema.allOf && parts.every((p) => p && typeof p === "object" && !Array.isArray(p)) ? Object.assign({}, ...(parts as Obj[])) : { one_of: parts };
  }
  if (schema.type === "array") return [shape(spec, schema.items, depth + 1, seen)];
  if (schema.properties) {
    const req: string[] = schema.required ?? [];
    const out: Obj = {};
    for (const [k, v] of Object.entries(schema.properties as Obj)) out[req.includes(k) ? `${k}*` : k] = depth >= 4 ? "..." : shape(spec, v as Obj, depth + 1, seen);
    return out;
  }
  if (schema.enum) return (schema.enum as unknown[]).slice(0, 40).join(" | ");
  return [schema.type ?? "any", schema.format].filter(Boolean).join(":");
}

function operation(spec: Obj, path: string, method: string, op: Obj, full: boolean): Obj {
  const out: Obj = { method: method.toUpperCase(), path, summary: op.summary ?? op.description ?? undefined, group: (op.tags ?? []).join(", ") || undefined };
  if (!full) return out;
  const params = [...(spec.paths[path].parameters ?? []), ...(op.parameters ?? [])] as Obj[];
  if (params.length) out.parameters = params.map((p) => `${p.name}${p.required ? "*" : ""} (${p.in}): ${JSON.stringify(shape(spec, p.schema ?? p))}`);
  const content = op.requestBody?.content as Obj | undefined;
  if (content) out.body = Object.fromEntries(Object.entries(content).map(([type, c]) => [type, shape(spec, (c as Obj).schema)]));
  const ok = op.responses?.["200"] ?? op.responses?.["201"];
  const okSchema = ok?.content && (Object.values(ok.content)[0] as Obj | undefined)?.schema;
  if (okSchema) out.returns = shape(spec, okSchema, 2);
  return out;
}

export type ReferenceQuery = { service: string; search?: string; method?: string; limit: number };

export async function searchReference(q: ReferenceQuery): Promise<Obj> {
  const spec = await loadSpec(q.service);
  const ops: { path: string; method: string; op: Obj }[] = [];
  for (const [path, item] of Object.entries(spec.paths as Obj)) for (const m of METHODS) if (item[m]) ops.push({ path, method: m, op: item[m] });

  const words = (q.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !q.method) {
    const groups: Record<string, number> = {};
    for (const o of ops) for (const t of o.op.tags ?? ["(none)"]) groups[t] = (groups[t] ?? 0) + 1;
    return { service: q.service, title: spec.info?.title, endpoints: ops.length, groups, next: "Search for a word from a group name or a path to see its endpoints and request formats." };
  }
  const hits = ops.filter((o) => {
    if (q.method && o.method !== q.method.toLowerCase()) return false;
    const hay = `${o.path} ${o.op.summary ?? ""} ${o.op.operationId ?? ""} ${(o.op.tags ?? []).join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const full = hits.length <= q.limit;
  return {
    service: q.service,
    matches: hits.length,
    ...(full ? { note: "A * marks a required field." } : { note: `Showing a short list because there are more than ${q.limit} matches. Narrow the search to see request formats.` }),
    endpoints: hits.slice(0, full ? q.limit : 200).map((o) => operation(spec, o.path, o.method, o.op, full)),
  };
}
