import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { signingKey } from "./config.js";

/**
 * A small, stateless OAuth 2.1 server for one owner.
 *
 * Nothing is stored: client registrations, authorization codes, access tokens
 * and refresh tokens are all signed with a key derived from your settings
 * (see config.ts). Changing CONNECTOR_PASSWORD, REZEN_API_KEY or AUTH_SECRET
 * makes every one of them invalid, which signs every client out.
 */

export const ACCESS_TOKEN_SECONDS = 60 * 60; // 1 hour
export const REFRESH_TOKEN_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const CODE_SECONDS = 5 * 60; // 5 minutes

type Typ = "client" | "code" | "access" | "refresh";

async function sign(typ: Typ, claims: Record<string, unknown>, issuer: string, seconds?: number): Promise<string> {
  const jwt = new SignJWT({ ...claims, typ }).setProtectedHeader({ alg: "HS256" }).setIssuer(issuer).setIssuedAt();
  if (seconds) jwt.setExpirationTime(`${seconds}s`);
  return jwt.sign(signingKey());
}

async function verify<T>(token: string, typ: Typ, issuer: string): Promise<T | null> {
  try {
    const { payload } = await jwtVerify(token, signingKey(), { issuer, algorithms: ["HS256"] });
    if (payload.typ !== typ) return null;
    return payload as T;
  } catch {
    return null;
  }
}

export function sha256b64url(s: string): string {
  return createHash("sha256").update(s).digest("base64url");
}

export interface ClientClaims {
  ruris: string[];
  name?: string;
}

export const issueClientId = (c: ClientClaims, iss: string) => sign("client", { ...c }, iss);
export const readClientId = (id: string, iss: string) => verify<ClientClaims>(id, "client", iss);

export interface CodeClaims {
  cid: string; // sha256 of the client_id
  ruri: string;
  cc: string; // PKCE S256 challenge
  scope?: string;
  res?: string;
}

export const issueCode = (c: CodeClaims, iss: string) => sign("code", { ...c }, iss, CODE_SECONDS);
export const readCode = (code: string, iss: string) => verify<CodeClaims>(code, "code", iss);

export interface AccessClaims {
  aud: string;
  scope?: string;
}

export interface RefreshClaims {
  cid: string;
  scope?: string;
  res?: string;
}

export async function issueTokens(opts: { cid: string; scope?: string; iss: string; resource: string }) {
  const access_token = await sign("access", { aud: opts.resource, scope: opts.scope }, opts.iss, ACCESS_TOKEN_SECONDS);
  const refresh_token = await sign(
    "refresh",
    { cid: opts.cid, scope: opts.scope, res: opts.resource },
    opts.iss,
    REFRESH_TOKEN_SECONDS,
  );
  return {
    access_token,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_SECONDS,
    refresh_token,
    ...(opts.scope ? { scope: opts.scope } : {}),
  };
}

export const readRefresh = (t: string, iss: string) => verify<RefreshClaims>(t, "refresh", iss);

export async function readAccess(token: string, iss: string, resource: string): Promise<AccessClaims | null> {
  const claims = await verify<AccessClaims>(token, "access", iss);
  if (!claims || claims.aud !== resource) return null;
  return claims;
}

/** PKCE check: base64url(sha256(verifier)) must equal the challenge. */
export function pkceOk(verifier: string | undefined, challenge: string): boolean {
  if (!verifier || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  return sha256b64url(verifier) === challenge;
}
