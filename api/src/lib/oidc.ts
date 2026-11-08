import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  generateKeyPairSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import type { OAuthClient, Role, User } from "@prisma/client";
import { env } from "../env.js";

/* The pieces of "sign in with your Duc in Altum account" that are not HTTP:
   the key that vouches for an identity, the tokens, and what an app is told
   about a person. The routes are in routes/oauth.ts. */

/// Where the app lives; also what ID tokens name as their issuer, so it has to be
/// the address the other apps reach us at.
export const issuer = env.APP_URL.replace(/\/+$/, "");

export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_DAYS = 30;
export const CODE_SECONDS = 60;

export const SUPPORTED_SCOPES = ["openid", "profile", "email", "offline_access"] as const;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const hashToken = sha256;

/// Random, URL-safe, and long enough that guessing is not a plan.
export const newToken = (prefix: string, bytes = 32) =>
  `${prefix}_${randomBytes(bytes).toString("base64url")}`;

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/* ── The signing key ─────────────────────────────────────────────────────── */

interface SigningKey {
  privateKey: KeyObject;
  kid: string;
  jwk: Record<string, unknown>;
}

let cached: SigningKey | null | undefined;

function readPem(raw: string) {
  const text = raw.trim().replace(/\\n/g, "\n");
  if (text.includes("BEGIN")) return text;
  // One line of base64 is how a multi-line key travels through an env var.
  return Buffer.from(text, "base64").toString("utf8");
}

/// The key that signs ID tokens, or null when none is configured in production
/// (so the routes can say so, rather than hand out tokens nobody can check later).
export function signingKey(): SigningKey | null {
  if (cached !== undefined) return cached;

  let privateKey: KeyObject;
  if (env.OIDC_SIGNING_KEY) {
    privateKey = createPrivateKey(readPem(env.OIDC_SIGNING_KEY));
  } else if (env.NODE_ENV === "production") {
    cached = null;
    return cached;
  } else {
    // A throwaway key: fine for trying things locally, since the apps fetch the
    // public half from /jwks each time they start.
    privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  }

  const publicJwk = createPublicKey(privateKey).export({ format: "jwk" }) as Record<string, unknown>;
  // The key id is a fingerprint of the public key, so rotating the key changes it
  // and apps know to fetch the new one.
  const kid = sha256(JSON.stringify({ e: publicJwk.e, kty: publicJwk.kty, n: publicJwk.n })).slice(
    0,
    24,
  );
  cached = { privateKey, kid, jwk: { ...publicJwk, kid, use: "sig", alg: "RS256" } };
  return cached;
}

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/// A signed JWT (RS256). Other apps check it against the public key at /jwks.
export function signJwt(claims: Record<string, unknown>) {
  const key = signingKey();
  if (!key) throw new Error("Single sign-on has no signing key configured");
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.kid }));
  const payload = b64url(JSON.stringify(claims));
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(key.privateKey);
  return `${header}.${payload}.${b64url(signature)}`;
}

/* ── PKCE, scopes, redirect addresses ────────────────────────────────────── */

/// S256 only: the "plain" method protects nothing.
export function pkceMatches(verifier: string, challenge: string) {
  if (verifier.length < 43 || verifier.length > 128) return false;
  const computed = createHash("sha256").update(verifier).digest("base64url");
  return safeEqual(computed, challenge);
}

/// The scopes asked for, narrowed to the ones we know. `openid` is always there:
/// this is a sign-in, not a general permission grant.
export function parseScope(raw: string | undefined) {
  const asked = (raw ?? "").split(/\s+/).filter(Boolean);
  const known = asked.filter((s): s is (typeof SUPPORTED_SCOPES)[number] =>
    (SUPPORTED_SCOPES as readonly string[]).includes(s),
  );
  const scopes = new Set<string>(["openid", ...known]);
  return [...scopes];
}

/// Where an app may be sent back to. https anywhere, plain http only to this
/// machine (for developing), or an app's own scheme (a phone app). Never a script,
/// never a fragment, never a wildcard.
export function redirectUriProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `"${value}" is not a web address`;
  }
  if (url.hash) return `"${value}" must not contain a #fragment`;
  if (value.includes("*")) return `"${value}" must be exact; wildcards are not allowed`;
  const scheme = url.protocol;
  if (["javascript:", "data:", "file:", "vbscript:", "blob:", "ftp:"].includes(scheme)) {
    return `"${value}" uses a scheme that is not allowed`;
  }
  if (scheme === "https:") return null;
  if (scheme === "http:") {
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ? null
      : `"${value}" must use https (plain http is only allowed for localhost)`;
  }
  // A phone app's own scheme, e.g. dia-photos://signed-in
  return null;
}

/* ── Who an app is told someone is ───────────────────────────────────────── */

export const roleAllowed = (client: Pick<OAuthClient, "allowedRoles">, role: Role) =>
  client.allowedRoles.length === 0 || client.allowedRoles.includes(role);

/// Only what the scopes ask for. `sub` is the account id, which never changes —
/// apps must key their own records on it, not on the login ID or the email.
export function claimsFor(user: User, scope: string) {
  const scopes = scope.split(" ");
  const claims: Record<string, unknown> = { sub: user.id };
  if (scopes.includes("profile")) {
    claims.name = `${user.firstName} ${user.lastName}`;
    claims.given_name = user.firstName;
    claims.family_name = user.lastName;
    claims.preferred_username = user.username;
    // ADMIN | TEACHER | PARENT | STUDENT
    claims.role = user.role;
  }
  if (scopes.includes("email")) {
    claims.email = user.email;
    // Typed in by an administrator, never confirmed by the person.
    claims.email_verified = false;
  }
  return claims;
}

/// AWS reads this claim when an ID token is traded for AWS credentials
/// (AssumeRoleWithWebIdentity) and turns it into session tags, so an AWS policy
/// can say "only TEACHER or ADMIN may upload" (aws:PrincipalTag/role). It carries
/// nothing beyond the `role` claim already given to apps that ask for `profile`.
export const AWS_TAGS_CLAIM = "https://aws.amazon.com/tags";

export function awsTagClaims(user: User, scope: string) {
  if (!scope.split(" ").includes("profile")) return {};
  return { [AWS_TAGS_CLAIM]: { principal_tags: { role: [user.role] } } };
}

export function makeIdToken(opts: {
  user: User;
  client: OAuthClient;
  scope: string;
  nonce?: string | null;
}) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    iss: issuer,
    aud: opts.client.clientId,
    iat: now,
    exp: now + ACCESS_TOKEN_SECONDS,
    ...(opts.nonce ? { nonce: opts.nonce } : {}),
    ...claimsFor(opts.user, opts.scope),
    ...awsTagClaims(opts.user, opts.scope),
  });
}
