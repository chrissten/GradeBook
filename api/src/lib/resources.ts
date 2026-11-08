import { extname } from "node:path";

/// What a teacher may put on a class. As with the homework dropbox, the stored
/// Content-Type comes from this table and never from the browser, so a file can only
/// be served back as one of these. HTML and SVG are left out on purpose: either could
/// run script in a student's browser.
const TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".rtf": "application/rtf",
  ".txt": "text/plain",
  ".md": "text/plain",
  ".csv": "text/csv",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

export const RESOURCE_EXTENSIONS = Object.keys(TYPES);
export const RESOURCE_MAX_BYTES = 25 * 1024 * 1024;
export const MAX_RESOURCES_PER_CLASS = 100;

export function resourceContentType(filename: string): string | null {
  return TYPES[extname(filename).toLowerCase()] ?? null;
}

/// A link must be a plain web address. Anything else (javascript:, data:, file:)
/// would run in or leave the page when a student clicks it.
export function webAddress(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
