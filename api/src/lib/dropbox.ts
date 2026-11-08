import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { extname } from "node:path";
import { env } from "../env.js";

/// What a student may hand in. The stored Content-Type comes from this table, never
/// from the browser, so an upload can only ever be served back as one of these.
const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".rtf": "application/rtf",
  ".txt": "text/plain",
};

export const ALLOWED_EXTENSIONS = Object.keys(TYPES);

export const LIMITS = {
  files: 12,
  fileBytes: 20 * 1024 * 1024,
  totalBytes: 60 * 1024 * 1024,
};

export function contentTypeFor(filename: string): string | null {
  return TYPES[extname(filename).toLowerCase()] ?? null;
}

/// Keeps a filename readable but safe to use as part of an S3 key and in a
/// download header: no path separators, no control characters, bounded length.
export function safeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "file";
  const ext = extname(base).toLowerCase();
  const stem = base
    .slice(0, base.length - ext.length)
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .replace(/\s+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 80);
  return `${stem || "file"}${ext}`;
}

export function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "class"
  );
}

/// A name or note ends up in an email header and body, so collapse anything that
/// could break a line and cap the length.
export function oneLine(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/// The page is public, so the only brake on a bot is how often one address may
/// hand work in. In memory is enough for one replica; a restart just resets it.
const hits = new Map<string, number[]>();
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 15;

export function tooManySubmissions(ip: string, now = Date.now()): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [key, times] of hits) {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(key);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Keeping bots out
// ---------------------------------------------------------------------------

/// The upload page asks for a form token when it loads and sends it back with the
/// files. A person needs a few seconds to choose files and type a name; a script
/// that posts straight to the endpoint has no token, a stale one, or one that came
/// back too fast. Tokens are signed, so nothing is stored, and they cannot be made
/// up. This stops the casual bot, not a determined one running a real browser, which
/// is what the per-address limit above is for.
const TOKEN_MIN_AGE_MS = 3_000;
const TOKEN_MAX_AGE_MS = 6 * 60 * 60 * 1000;

function sign(payload: string) {
  return createHmac("sha256", env.JWT_SECRET).update(`dropbox-form:${payload}`).digest("base64url");
}

export function makeFormToken(now = Date.now()): string {
  const payload = `${now.toString(36)}.${randomBytes(6).toString("base64url")}`;
  return `${payload}.${sign(payload)}`;
}

export type FormTokenProblem = "missing" | "invalid" | "too-fast" | "expired";

export function checkFormToken(token: string | undefined, now = Date.now()): FormTokenProblem | null {
  if (!token) return "missing";
  const parts = token.split(".");
  if (parts.length !== 3) return "invalid";
  const [issued, nonce, signature] = parts as [string, string, string];
  const expected = sign(`${issued}.${nonce}`);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "invalid";
  const age = now - parseInt(issued, 36);
  if (!Number.isFinite(age) || age < 0) return "invalid";
  if (age < TOKEN_MIN_AGE_MS) return "too-fast";
  if (age > TOKEN_MAX_AGE_MS) return "expired";
  return null;
}
