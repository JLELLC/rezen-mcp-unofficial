import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Settings come only from environment variables, which you set in your own
 * Vercel project. Nothing here is ever logged or returned to a client.
 */

export const MIN_PASSWORD_LENGTH = 12;

export class ConfigError extends Error {}

export function rezenApiKey(): string {
  const key = process.env.REZEN_API_KEY?.trim();
  if (!key) throw new ConfigError("REZEN_API_KEY is not set in this Vercel project.");
  return key;
}

const OFF = /^(false|0|no|off|none)$/i;

/**
 * Every tool is offered by default, so each one can be switched on or off in the
 * AI client's own connector settings. A host who wants a read-only connector can
 * set REZEN_WRITE_ENABLED=false: the write tools then aren't offered at all and
 * the reZEN client refuses anything but GET.
 */
export function writesEnabled(): boolean {
  return !OFF.test((process.env.REZEN_WRITE_ENABLED ?? "").trim());
}

/**
 * Risky tools change who gets paid or who can sign in. They are offered by default
 * (every use still needs the owner's approval code). A host can hide them with
 * REZEN_RISKY_TOOLS=none, or offer only some by listing their names, comma separated.
 */
export function riskyToolEnabled(name: string): boolean {
  if (!writesEnabled()) return false;
  const raw = (process.env.REZEN_RISKY_TOOLS ?? "").trim();
  if (!raw) return true;
  if (OFF.test(raw)) return false;
  const list = raw.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  return list.includes("all") || list.includes(name.toLowerCase());
}

function connectorPassword(): string {
  const pw = process.env.CONNECTOR_PASSWORD ?? "";
  if (pw.length < MIN_PASSWORD_LENGTH) {
    throw new ConfigError(
      `CONNECTOR_PASSWORD must be set in this Vercel project and be at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  }
  return pw;
}

/**
 * The key that signs every OAuth client id, code and token.
 * It is derived from your connector password and reZEN key (plus AUTH_SECRET if you set one),
 * so changing any of them signs everyone out at once.
 */
export function signingKey(): Uint8Array {
  const material = [connectorPassword(), rezenApiKey(), process.env.AUTH_SECRET ?? ""].join("\u0000");
  return new Uint8Array(createHmac("sha256", material).update("rezen-mcp/signing-key/v1").digest());
}

export function checkPassword(candidate: string): boolean {
  const expected = createHash("sha256").update(connectorPassword()).digest();
  const given = createHash("sha256").update(candidate ?? "").digest();
  return timingSafeEqual(expected, given);
}

/** Hosts that may receive an OAuth redirect. Claude's own callback hosts, plus localhost for Claude Code. */
export function allowedRedirectHosts(): string[] {
  const extra = (process.env.ALLOWED_REDIRECT_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return ["claude.ai", "claude.com", ...extra];
}

export function isAllowedRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  const host = u.hostname.toLowerCase();
  if (u.protocol === "http:") return host === "localhost" || host === "127.0.0.1";
  if (u.protocol !== "https:") return false;
  return allowedRedirectHosts().includes(host);
}
