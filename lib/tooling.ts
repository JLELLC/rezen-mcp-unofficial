import { RezenError, stripSecrets } from "./rezen.js";

/**
 * MCP annotations, so Claude (or any MCP client) can tell what each tool does
 * and let you switch tools on or off one at a time.
 */
export const HINTS = {
  /** Only reads. */
  read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  /** Adds something new. Nothing existing is changed. Doing it twice adds two. */
  add: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  /** Replaces what was there. Doing it twice with the same input changes nothing more. */
  set: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  /** Removes something. Doing it twice changes nothing more. */
  remove: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  /** Can't be taken back, and doing it twice isn't the same as once. */
  final: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
} as const;

const MAX_CHARS = 60_000;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Turns an answer into text that always fits and never loses records quietly.
 * If it's too long, whole items are dropped from the end of the longest list and
 * a note at the top says how many were left out and how to get them.
 */
export function render(data: unknown, max = MAX_CHARS, filter = true): string {
  const clean = filter ? stripSecrets(data) : data;
  const body = JSON.stringify(clean, null, 1);
  if (body.length <= max) return body;

  const top = clean as Record<string, unknown>;
  const isList = Array.isArray(clean);
  const key = isList ? null : clean && typeof clean === "object" ? Object.keys(top).filter((k) => Array.isArray(top[k])).sort((x, y) => (top[y] as unknown[]).length - (top[x] as unknown[]).length)[0] : undefined;
  const items = isList ? (clean as unknown[]) : key ? (top[key] as unknown[]) : null;
  if (items && items.length > 1) {
    for (let keep = items.length - 1; keep >= 1; keep--) {
      const note = `INCOMPLETE: only the first ${keep} of ${items.length} items fit in one answer. The other ${items.length - keep} were left out. Ask again with page_size ${keep} or smaller, or use a summary or a narrower call.`;
      const out = JSON.stringify(isList ? { incomplete: note, items: items.slice(0, keep) } : { incomplete: note, ...top, [key!]: items.slice(0, keep) }, null, 1);
      if (out.length <= max) return out;
    }
  }
  return `INCOMPLETE: this answer was cut at ${max} characters, so the end is missing. Use a narrower call.\n\n${body.slice(0, max)}`;
}

/** Every answer goes through the privacy filter, write tools included. */
export function text(data: unknown, isError = false) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: "text" as const, text: render(data) }] };
}

export function fail(e: unknown) {
  const msg = e instanceof RezenError ? e.message : `Unexpected error: ${(e as Error)?.message ?? String(e)}`;
  return { isError: true, content: [{ type: "text" as const, text: msg }] };
}

export async function run(fn: () => Promise<unknown>) {
  try {
    return text(await fn());
  } catch (e) {
    return fail(e);
  }
}

/** Tool names switched off with REZEN_DISABLED_TOOLS (comma separated), for clients that can't toggle tools themselves. */
export function disabledTools(): Set<string> {
  return new Set(
    (process.env.REZEN_DISABLED_TOOLS ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  );
}
