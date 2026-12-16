import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { signingKey } from "./config.js";
import { RezenError } from "./rezen.js";

/**
 * A person's approval for risky tools.
 *
 * A risky tool never acts on its first call. It answers with a preview and a link
 * to this connector's /confirm page. There the owner reads exactly what will change,
 * types the connector password, and gets a short approval code. The tool acts only
 * when called again with the same input and that code.
 *
 * The AI can't produce the code itself: it is derived from the connector's signing
 * key and is shown only after the password is entered. The code fits one tool with
 * one exact input, and stops working after 5 to 10 minutes.
 *
 * This is used instead of MCP elicitation because the server keeps no session
 * between requests, so it has no way to ask the client a question mid-call. It
 * also works in every MCP client, and can't be auto-approved by a client setting.
 */

const SLOT_MS = 5 * 60_000;
const REQUEST_SECONDS = 10 * 60;

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export function actionHash(tool: string, args: unknown): string {
  return createHash("sha256").update(`${tool}\n${canonical(args)}`).digest("base64url");
}

const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no look-alike letters

function codeFor(hash: string, slot: number): string {
  const mac = createHmac("sha256", signingKey()).update(`rezen-mcp/approve/v1\n${hash}\n${slot}`).digest();
  let out = "";
  for (let i = 0; i < 10; i++) out += ALPHABET[mac[i] % ALPHABET.length];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function approvalCode(hash: string, now = Date.now()): string {
  return codeFor(hash, Math.floor(now / SLOT_MS));
}

/** Codes already used on this server instance. Best effort: the code also expires on its own. */
const used = new Set<string>();

export function checkApproval(tool: string, args: unknown, code: string, now = Date.now()): void {
  const hash = actionHash(tool, args);
  const given = Buffer.from(code.trim().toUpperCase());
  const slot = Math.floor(now / SLOT_MS);
  const ok = [slot, slot - 1].some((s) => {
    const want = Buffer.from(codeFor(hash, s));
    return want.length === given.length && timingSafeEqual(want, given);
  });
  if (!ok) {
    throw new RezenError(
      "That approval code doesn't fit this exact action, or it has expired. Nothing was changed. " +
        "Call the tool again without a code to get a fresh approval link. If any detail changed, the owner has to approve again.",
    );
  }
  const key = `${hash}:${given.toString()}`;
  if (used.has(key)) throw new RezenError("That approval code was already used. Nothing was changed. Ask the owner to approve again.");
  used.add(key);
}

export interface PendingAction {
  tool: string;
  title: string;
  lines: string[];
  warning: string;
  hash: string;
}

/** The preview that travels to the /confirm page, encrypted so the details aren't readable in the link. */
export async function pendingToken(p: PendingAction, issuer: string): Promise<string> {
  return new EncryptJWT({ ...p, typ: "confirm" })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuer(issuer)
    .setIssuedAt()
    .setExpirationTime(`${REQUEST_SECONDS}s`)
    .encrypt(signingKey());
}

export async function readPending(token: string, issuer: string): Promise<PendingAction | null> {
  try {
    const { payload } = await jwtDecrypt(token, signingKey(), { issuer });
    if (payload.typ !== "confirm" || typeof payload.hash !== "string") return null;
    return payload as unknown as PendingAction;
  } catch {
    return null;
  }
}
