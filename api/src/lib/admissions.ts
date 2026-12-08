import { createHash, randomBytes } from "node:crypto";
import type { AdmissionDocumentKind, ApplicationStatus } from "@prisma/client";

/* Admissions: a family with no account applies for a child from a public page.

   The family's way back in is a secret link, not a login: 32 random bytes, kept only as a hash, and
   carried after the # of the address so it never reaches a server log or a Referer header. Anyone
   with the link can read and change the application until it is submitted, which is why the link
   is only ever shown to the person who started it and emailed to the address they gave. Uploaded
   documents are never served back on the link: once handed in, only a signed-in administrator can
   open them, so a forwarded link exposes what was typed and nothing more. */

export function newApplicationToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashApplicationToken(token) };
}

export function hashApplicationToken(token: string) {
  return createHash("sha256").update(`admissions:${token}`).digest("hex");
}

/// A token is exactly what newApplicationToken makes; anything else is refused before the
/// database is asked.
export function looksLikeToken(value: string | undefined): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export const DOCUMENT_KINDS: { value: AdmissionDocumentKind; label: string }[] = [
  { value: "LEARNING_PLAN", label: "Learning plan (IEP, 504, other)" },
  { value: "REPORT_CARD", label: "Report card or transcript" },
  { value: "PSYCH_EVAL", label: "Psychological or educational evaluation" },
  { value: "TEST_SCORES", label: "Standardized test scores" },
  { value: "RECOMMENDATION", label: "Letter of recommendation" },
  { value: "MEDICAL", label: "Medical or immunization record" },
  { value: "CERTIFICATE", label: "Birth or baptismal certificate" },
  { value: "OTHER", label: "Something else" },
];

export const GRADES = ["Pre-K", "K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];

/// The school years a family can apply for: the one under way and the next. A school year here
/// starts in August, so from August on "this year" is the one that has just begun.
export function applicableSchoolYears(today = new Date()) {
  const start = today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1;
  return [`${start}-${start + 1}`, `${start + 1}-${start + 2}`];
}

export const ADMISSION_LIMITS = {
  /// Per upload.
  filesPerUpload: 10,
  fileBytes: 25 * 1024 * 1024,
  /// Per application, so a family cannot fill the bucket.
  documents: 40,
  totalBytes: 250 * 1024 * 1024,
};

/// Whether the family may still change what they typed. Only a draft: once submitted, what the
/// office is reading cannot shift under it. The office sends it back as a draft to reopen it.
export const familyCanEdit = (status: ApplicationStatus) => status === "DRAFT";

/// Whether the family may add a document. Also after submitting, while the office is still
/// deciding: "send us the evaluation when you have it" is the usual way.
export const familyCanUpload = (status: ApplicationStatus) =>
  status === "DRAFT" || status === "SUBMITTED" || status === "REVIEWING";

/// What a family sees of where their application is. The decision itself is the office's to tell
/// them, in person or by letter, so accepted, waitlisted and declined all read as "submitted" here.
export function familyStatus(status: ApplicationStatus): "DRAFT" | "SUBMITTED" | "WITHDRAWN" {
  if (status === "DRAFT") return "DRAFT";
  if (status === "WITHDRAWN") return "WITHDRAWN";
  return "SUBMITTED";
}

/// Which way the office may move an application. Enrolling is its own action (it makes records),
/// so ENROLLED is never set by hand, and an enrolled child's application stays enrolled.
export function canMoveTo(from: ApplicationStatus, to: ApplicationStatus) {
  if (from === to) return true;
  if (from === "ENROLLED" || to === "ENROLLED") return false;
  return true;
}

interface ApplicationFields {
  firstName: string;
  lastName: string;
  birthDate: Date | null;
  gradeApplying: string | null;
  schoolYear: string | null;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}

interface ParentFields {
  firstName: string;
  lastName: string;
  relationship: string | null;
  email: string | null;
  phone: string | null;
  sameAddress: boolean;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}

const blank = (value: string | null | undefined) => !value || value.trim() === "";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/// What still has to be filled in before the application can be submitted, in words a parent can
/// act on. Empty means it is ready.
export function missingForSubmit(application: ApplicationFields, parents: ParentFields[]): string[] {
  const missing: string[] = [];
  if (blank(application.firstName) || blank(application.lastName)) missing.push("The student's first and last name");
  if (!application.birthDate) missing.push("The student's date of birth");
  if (blank(application.gradeApplying)) missing.push("The grade the student is applying for");
  if (blank(application.schoolYear)) missing.push("The school year the student would start");
  if (blank(application.addressLine1) || blank(application.city) || blank(application.state) || blank(application.postalCode)) {
    missing.push("The student's home address");
  }

  if (parents.length === 0) missing.push("At least one parent or guardian");
  parents.forEach((parent, index) => {
    const who = blank(parent.firstName) && blank(parent.lastName)
      ? `Parent or guardian ${index + 1}`
      : `${parent.firstName} ${parent.lastName}`.trim();
    if (blank(parent.firstName) || blank(parent.lastName)) missing.push(`${who}: first and last name`);
    if (blank(parent.relationship)) missing.push(`${who}: relationship to the student`);
    if (blank(parent.email) && blank(parent.phone)) missing.push(`${who}: an email address or a phone number`);
    if (!blank(parent.email) && !EMAIL.test(parent.email!.trim())) missing.push(`${who}: check the email address`);
    if (!parent.sameAddress && (blank(parent.addressLine1) || blank(parent.city) || blank(parent.state) || blank(parent.postalCode))) {
      missing.push(`${who}: their address`);
    }
  });
  if (parents.length > 0 && !parents.some((p) => !blank(p.email) && EMAIL.test(p.email!.trim()))) {
    missing.push("An email address for at least one parent or guardian");
  }
  return missing;
}

/// A parent's typed address, or the child's when they live there.
export function parentAddress(
  parent: ParentFields & { addressLine2?: string | null },
  child: ApplicationFields & { addressLine2?: string | null },
) {
  const from = parent.sameAddress ? child : parent;
  return [
    from.addressLine1,
    from.addressLine2,
    [from.city, [from.state, from.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
  ]
    .filter((line) => line && line.trim())
    .join("\n");
}
