import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { env } from "../env.js";
import { s3 } from "./aws.js";

/* Where private uploads that are never handed out by a link live: the admissions documents.

   In production they go to the private S3 bucket (ADMISSIONS_BUCKET, or the dropbox's own
   bucket), and are read back through the API by a signed-in administrator only, never by a
   presigned link that could be forwarded. On a laptop with no bucket (`npm run demo`) they go
   to a folder under api/.devdb, which is never committed, so the whole process can be tried
   without AWS. Production with no bucket refuses uploads rather than writing to a disk that
   Railway throws away on the next deploy. */

const here = dirname(fileURLToPath(import.meta.url));
const localRoot = resolve(here, "../../.devdb/files");

const bucket = () => env.ADMISSIONS_BUCKET ?? env.DROPBOX_BUCKET;

export function fileStoreReady(): boolean {
  return Boolean(bucket()) || env.NODE_ENV !== "production";
}

/// A key is always made by this app (see the callers), but a path built from one must still never
/// leave the folder.
function localPath(key: string) {
  const path = resolve(localRoot, key);
  if (!path.startsWith(localRoot + sep)) throw new Error("bad file key");
  return path;
}

export async function putFile(key: string, data: Buffer, contentType: string) {
  const name = bucket();
  if (name) {
    await s3.send(new PutObjectCommand({ Bucket: name, Key: key, Body: data, ContentType: contentType }));
    return;
  }
  if (!fileStoreReady()) throw new Error("no file storage configured");
  const path = localPath(key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

export async function getFile(key: string): Promise<Buffer> {
  const name = bucket();
  if (name) {
    const result = await s3.send(new GetObjectCommand({ Bucket: name, Key: key }));
    const bytes = await result.Body?.transformToByteArray();
    if (!bytes) throw new Error("empty object");
    return Buffer.from(bytes);
  }
  return readFile(localPath(key));
}

/// Removes a file. A file that is already gone is not an error.
export async function deleteFile(key: string) {
  const name = bucket();
  if (name) {
    await s3.send(new DeleteObjectCommand({ Bucket: name, Key: key }));
    return;
  }
  await rm(localPath(key), { force: true });
}

