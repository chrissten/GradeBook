import { ApiError } from "./client";

/* Admissions. The family's half has no account: their way in is the secret after the # in their
   link, sent in a header so it never lands in an address a server logs. The office's half uses the
   ordinary signed-in `api` helper. */

const PREFIX = `${import.meta.env.VITE_API_URL ?? ""}/api/v1`;

export type ApplicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "REVIEWING"
  | "ACCEPTED"
  | "WAITLISTED"
  | "DECLINED"
  | "WITHDRAWN"
  | "ENROLLED";

export interface ApplicationParent {
  id?: string;
  firstName: string;
  lastName: string;
  relationship: string | null;
  email: string | null;
  phone: string | null;
  employer: string | null;
  occupation: string | null;
  sameAddress: boolean;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  livesWithStudent: boolean;
  hasCustody: boolean;
  isPrimaryContact: boolean;
}

export interface ApplicationDocument {
  id: string;
  kind: string;
  description: string | null;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  addedAfterSubmit: boolean;
}

/// What the family types about the child.
export interface ChildFields {
  firstName: string;
  middleName: string | null;
  lastName: string;
  preferredName: string | null;
  birthDate: string | null;
  gender: string | null;
  gradeApplying: string | null;
  schoolYear: string | null;
  currentSchool: string | null;
  currentGrade: string | null;
  primaryLanguage: string | null;
  otherLanguages: string | null;
  ethnicity: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  medicalNotes: string | null;
  learningSupport: string | null;
  familyNotes: string | null;
}

export interface FamilyApplication extends ChildFields {
  status: "DRAFT" | "SUBMITTED" | "WITHDRAWN";
  contactEmail: string;
  canEdit: boolean;
  canUpload: boolean;
  submittedAt: string | null;
  familyMessage: string | null;
  missing: string[];
  parents: ApplicationParent[];
  documents: ApplicationDocument[];
}

export interface StaffApplication extends ChildFields {
  id: string;
  status: ApplicationStatus;
  contactEmail: string;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  familyMessage: string | null;
  reviewNotes: string | null;
  studentId: string | null;
  missing: string[];
  createdAt: string;
  updatedAt: string;
  parents: ApplicationParent[];
  documents: ApplicationDocument[];
}

export interface ApplicationSummary {
  id: string;
  status: ApplicationStatus;
  studentName: string;
  gradeApplying: string | null;
  schoolYear: string | null;
  contactEmail: string;
  parents: string;
  documentCount: number;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  studentId: string | null;
}

export interface AdmissionsForm {
  schoolName: string;
  grades: string[];
  schoolYears: string[];
  documentKinds: { value: string; label: string }[];
  limits: { filesPerUpload: number; fileBytes: number; documents: number; extensions: string[] };
  uploadsEnabled: boolean;
  formToken: string;
}

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "New",
  REVIEWING: "Reviewing",
  ACCEPTED: "Accepted",
  WAITLISTED: "Waitlisted",
  DECLINED: "Declined",
  WITHDRAWN: "Withdrawn",
  ENROLLED: "Enrolled",
};

export function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function blankParent(first = false): ApplicationParent {
  return {
    firstName: "",
    lastName: "",
    relationship: null,
    email: null,
    phone: null,
    employer: null,
    occupation: null,
    sameAddress: true,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    livesWithStudent: true,
    hasCustody: true,
    isPrimaryContact: first,
  };
}

/// A call from the public page: no sign-in, only the family's secret or the page's form token.
export async function applyApi<T>(
  path: string,
  options: { method?: string; body?: unknown; formData?: FormData; token?: string; formToken?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) headers["x-application-token"] = options.token;
  if (options.formToken) headers["x-form-token"] = options.formToken;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${PREFIX}${path}`, {
    method: options.method ?? (options.body !== undefined || options.formData ? "POST" : "GET"),
    headers,
    body: options.formData ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  if (response.status === 204) return undefined as T;
  if (!response.ok) {
    const detail = await response.json().catch(() => ({ error: "Error", message: response.statusText }));
    throw new ApiError(response.status, detail.error ?? "Error", detail.message ?? "Request failed");
  }
  return (await response.json()) as T;
}

/// The same list the API keeps (lib/admissions.ts), for showing a document's kind.
export const DOCUMENT_LABELS: Record<string, string> = {
  LEARNING_PLAN: "Learning plan (IEP, 504, other)",
  REPORT_CARD: "Report card or transcript",
  PSYCH_EVAL: "Psychological or educational evaluation",
  TEST_SCORES: "Standardized test scores",
  RECOMMENDATION: "Letter of recommendation",
  MEDICAL: "Medical or immunization record",
  CERTIFICATE: "Birth or baptismal certificate",
  OTHER: "Something else",
};
