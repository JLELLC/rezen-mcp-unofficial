/**
 * Privacy filter applied to every tool answer, the raw explorer included.
 *
 * reZEN answers can carry personal and financial details about you, your
 * clients and other agents. By default this:
 *   - always removes credentials (keys, tokens, passwords, signing links),
 *   - removes personal details nobody needs in a chat (birth dates, home
 *     addresses, emergency contacts, ID and license images, signatures),
 *   - shows bank, routing and account numbers and tax ids as their last 4 only.
 * Amounts (payouts, payments, deposits, income) are shown as reZEN returns them.
 *
 * Set REZEN_PRIVACY_FILTER=off to keep only the credential rule. It works on
 * field names anywhere in the answer, so new fields Real adds later are caught too.
 */

const HIDDEN = "[hidden]";

/** Credentials. Removed always, whatever the setting. */
const CREDENTIAL_KEYS: RegExp[] = [
  /api.?key/i,
  /^key(.?value)?$/i,
  /secret/i,
  /token/i,
  /password/i,
  /^hash/i,
  /signing.?(url|link)/i,
  /signature.?(url|link|image)/i,
];

/** Personal details, removed unless the filter is off. */
const PERSONAL_KEYS: RegExp[] = [
  // birth dates and age
  /birth/i,
  /^dob$/i,
  // emergency contacts
  /emergency/i,
  /next.?of.?kin/i,
  // government id and id images
  /driver/i,
  /passport/i,
  /national.?id/i,
  /government.?id/i,
  /^id.?(image|photo|document|card)/i,
  /identification/i,
  /license.?image/i,
  /image.?(path|key)/i,
  // signatures and back-office records
  /stripe/i,
  /charge.?id/i,
  /signature/i,
  /signed.?(name|by|ip|document)/i,
  /^(ica|loi)/i,
  /^applications?$/i,
  /vendor.?(number|no|num|id|code)/i,
  /dynamics/i,
  /^msd/i,
  // home and personal addresses (property addresses are kept, see below)
  /^(home|mailing|personal|residential|residence|primary|billing)(.?address)?$/i,
  /^(home|mailing|personal|residential|billing).?address/i,
];

/** Numbers shown as their last 4 characters unless the filter is off. */
const MASK_KEYS: RegExp[] = [
  /ssn/i,
  /social.?security/i,
  /^(f?ein|tin)$/i,
  /ein.?(number|no)$/i,
  /tax.?(id|identification|number)/i,
  /taxpayer/i,
  /routing/i,
  /^aba/i,
  /iban/i,
  /swift/i,
  /account.?(number|no|num)/i,
];

/** Keys that mark an object as describing a person rather than a property. */
const PERSON_KEYS = /^(firstName|lastName|fullName|emailAddress|email|phoneNumber|phone|participantRole)$/;

/** Address-like keys removed only inside objects that describe a person. */
const PERSON_ADDRESS = /^(?!email).*(address|street|zip|postal)/i;

/** Values that look like an SSN or EIN, wherever they appear. */
const TAX_ID_VALUE = /\b(\d{3}-\d{2}-\d{4}|\d{2}-\d{7})\b/g;

export function mask(value: unknown): string {
  const s = String(value ?? "").replace(/\s/g, "");
  if (s.length <= 4) return "****";
  return `****${s.slice(-4)}`;
}

function maskTaxIds(s: string): string {
  return s.replace(TAX_ID_VALUE, (m) => mask(m.replace(/-/g, "")));
}

export function privacyFilterOn(): boolean {
  return !/^(off|false|0|no)$/i.test((process.env.REZEN_PRIVACY_FILTER ?? "").trim());
}

export function redact(value: unknown, depth = 0, full = privacyFilterOn()): unknown {
  if (depth > 30) return HIDDEN;
  if (typeof value === "string") return full ? maskTaxIds(value) : value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, full));
  if (!value || typeof value !== "object") return value;

  const obj = value as Record<string, unknown>;
  const isPerson = full && Object.keys(obj).some((k) => PERSON_KEYS.test(k));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (CREDENTIAL_KEYS.some((re) => re.test(k))) continue;
    if (full) {
      if (PERSONAL_KEYS.some((re) => re.test(k))) continue;
      if (isPerson && PERSON_ADDRESS.test(k)) continue;
      if (MASK_KEYS.some((re) => re.test(k)) && (typeof v === "string" || typeof v === "number")) {
        out[k] = mask(v);
        continue;
      }
    }
    out[k] = redact(v, depth + 1, full);
  }
  return out;
}
