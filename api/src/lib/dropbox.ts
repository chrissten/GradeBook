import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { extname } from "node:path";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { FastifyRequest } from "fastify";
import { env } from "../env.js";
import { s3 } from "./aws.js";
import { AppError } from "./errors.js";
import { nameKey } from "./assignmentCode.js";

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

export function tooManySubmissions(ip: string, now = Date.now(), max = MAX_PER_WINDOW): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) {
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

// ---------------------------------------------------------------------------
// Reading and storing an upload (shared by the public page and a teacher's own hand-in)
// ---------------------------------------------------------------------------

export interface IncomingFile {
  name: string;
  contentType: string;
  data: Buffer;
}

export interface StoredFile {
  name: string;
  key: string;
  size: number;
  contentType: string;
}

/// Reads a multipart hand-in: the text fields, and each file checked for type, size and count.
/// The messages are for people (a student or a teacher), so they say what to do.
export async function readUpload(request: FastifyRequest): Promise<{ fields: Record<string, string>; files: IncomingFile[] }> {
  const fields: Record<string, string> = {};
  const files: IncomingFile[] = [];
  let total = 0;

  const parts = request.parts({ limits: { fileSize: LIMITS.fileBytes, files: LIMITS.files + 1, fields: 10 } });
  for await (const part of parts) {
    if (part.type === "field") {
      if (typeof part.value === "string") fields[part.fieldname] = part.value;
      continue;
    }
    const shown = oneLine(part.filename ?? "", 80);
    if (!part.filename) {
      // An empty file input arrives as a nameless part; drain and ignore it.
      await part.toBuffer().catch(() => undefined);
      continue;
    }
    if (files.length >= LIMITS.files) {
      throw new AppError(400, "Bad Request", `You can hand in at most ${LIMITS.files} files at once`);
    }
    const contentType = contentTypeFor(part.filename);
    if (!contentType) {
      throw new AppError(400, "Bad Request", `"${shown}" is not a type we accept. Use a photo, PDF, or document.`);
    }
    const data = await part.toBuffer();
    if (part.file.truncated) {
      throw new AppError(413, "Payload Too Large", `"${shown}" is larger than ${humanSize(LIMITS.fileBytes)}`);
    }
    if (data.length === 0) throw new AppError(400, "Bad Request", `"${shown}" is empty`);
    total += data.length;
    if (total > LIMITS.totalBytes) {
      throw new AppError(413, "Payload Too Large", `Keep the whole upload under ${humanSize(LIMITS.totalBytes)}`);
    }
    files.push({ name: safeFilename(part.filename), contentType, data });
  }
  return { fields, files };
}

/// Puts each file in the bucket under `prefix`, numbered in the order given.
export async function storeFiles(
  prefix: string,
  files: IncomingFile[],
  metadata: Record<string, string>,
): Promise<StoredFile[]> {
  const stored: StoredFile[] = [];
  for (const [index, file] of files.entries()) {
    const key = `${prefix}/${index + 1}-${file.name}`;
    await s3.send(
      new PutObjectCommand({ Bucket: env.DROPBOX_BUCKET, Key: key, Body: file.data, ContentType: file.contentType, Metadata: metadata }),
    );
    stored.push({ name: file.name, key, size: file.data.length, contentType: file.contentType });
  }
  return stored;
}

/// Where one hand-in's files go: class, then assignment ID, then student, so the scans of an
/// assignment sit together and match the folder of the same name on a teacher's computer.
export function submissionPrefix(parts: {
  className: string;
  assignmentCode: string | null;
  studentName: string;
  submissionId: string;
}): string {
  const who = nameKey(parts.studentName);
  return [
    slug(parts.className),
    parts.assignmentCode ?? "unfiled",
    who ? slug(who) : "student",
    `${new Date().toISOString().slice(0, 10)}_${parts.submissionId}`,
  ].join("/");
}
