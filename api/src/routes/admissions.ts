import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { AdmissionApplication, AdmissionDocument, AdmissionParent, Prisma } from "@prisma/client";
import { env } from "../env.js";
import { prisma } from "../lib/prisma.js";
import { errorSchema } from "../lib/http.js";
import { AppError, badRequest, conflict, notFound } from "../lib/errors.js";
import { requireAdmin } from "../lib/access.js";
import { sendMail } from "../lib/mailer.js";
import { recipientsFor } from "../lib/addresses.js";
import { firstFreeUsername, suggestUsername } from "../lib/username.js";
import {
  ALLOWED_EXTENSIONS,
  checkFormToken,
  contentTypeFor,
  humanSize,
  makeFormToken,
  oneLine,
  safeFilename,
  tooManySubmissions,
} from "../lib/dropbox.js";
import { deleteFile, fileStoreReady, getFile, putFile } from "../lib/fileStore.js";
import {
  ADMISSION_LIMITS,
  DOCUMENT_KINDS,
  GRADES,
  applicableSchoolYears,
  canMoveTo,
  familyCanEdit,
  familyCanUpload,
  familyStatus,
  hashApplicationToken,
  looksLikeToken,
  missingForSubmit,
  newApplicationToken,
} from "../lib/admissions.js";

/* Two halves: the family's, reached with the secret from their link and no account, and the
   office's, for signed-in administrators only. The family's half never returns the office's notes,
   the real status, or a document's contents. */

const STATUSES = ["DRAFT", "SUBMITTED", "REVIEWING", "ACCEPTED", "WAITLISTED", "DECLINED", "WITHDRAWN", "ENROLLED"] as const;
const KINDS = DOCUMENT_KINDS.map((k) => k.value) as [string, ...string[]];

/// Free text a family typed: trimmed, and empty means nothing.
const text = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value && value.trim() ? value.trim() : null));

const name = (max = 80) =>
  z
    .string()
    .max(max)
    .optional()
    .transform((value) => (value ?? "").trim());

/// Saved as typed, half-finished or not (the page saves while the family types); whether it is a
/// real address is checked on submit, by missingForSubmit.
const email = z
  .string()
  .max(200)
  .nullable()
  .optional()
  .transform((value) => (value && value.trim() ? value.trim().toLowerCase() : null));

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2016-04-02")
  .nullable()
  .optional()
  .transform((value) => (value ? new Date(`${value}T00:00:00.000Z`) : null));

const parentInput = z.object({
  firstName: name(),
  lastName: name(),
  relationship: text(40),
  email,
  phone: text(40),
  employer: text(120),
  occupation: text(120),
  sameAddress: z.boolean().default(true),
  addressLine1: text(120),
  addressLine2: text(120),
  city: text(80),
  state: text(40),
  postalCode: text(20),
  livesWithStudent: z.boolean().default(true),
  hasCustody: z.boolean().default(true),
  isPrimaryContact: z.boolean().default(false),
});

const applicationInput = z.object({
  firstName: name(),
  middleName: text(80),
  lastName: name(),
  preferredName: text(80),
  birthDate: day,
  gender: text(40),
  gradeApplying: text(10),
  schoolYear: text(20),
  currentSchool: text(150),
  currentGrade: text(10),
  primaryLanguage: text(60),
  otherLanguages: text(120),
  ethnicity: text(120),
  addressLine1: text(120),
  addressLine2: text(120),
  city: text(80),
  state: text(40),
  postalCode: text(20),
  medicalNotes: text(2000),
  learningSupport: text(2000),
  familyNotes: text(2000),
  parents: z.array(parentInput).max(6, "List at most six parents or guardians"),
});

const parentSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  relationship: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  employer: z.string().nullable(),
  occupation: z.string().nullable(),
  sameAddress: z.boolean(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  livesWithStudent: z.boolean(),
  hasCustody: z.boolean(),
  isPrimaryContact: z.boolean(),
});

const documentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  description: z.string().nullable(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  createdAt: z.string(),
  /// Sent in after the application was submitted.
  addedAfterSubmit: z.boolean(),
});

const childFields = {
  firstName: z.string(),
  middleName: z.string().nullable(),
  lastName: z.string(),
  preferredName: z.string().nullable(),
  birthDate: z.string().nullable(),
  gender: z.string().nullable(),
  gradeApplying: z.string().nullable(),
  schoolYear: z.string().nullable(),
  currentSchool: z.string().nullable(),
  currentGrade: z.string().nullable(),
  primaryLanguage: z.string().nullable(),
  otherLanguages: z.string().nullable(),
  ethnicity: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  medicalNotes: z.string().nullable(),
  learningSupport: z.string().nullable(),
  familyNotes: z.string().nullable(),
};

const familyViewSchema = z.object({
  ...childFields,
  status: z.enum(["DRAFT", "SUBMITTED", "WITHDRAWN"]),
  contactEmail: z.string(),
  canEdit: z.boolean(),
  canUpload: z.boolean(),
  submittedAt: z.string().nullable(),
  familyMessage: z.string().nullable(),
  missing: z.array(z.string()),
  parents: z.array(parentSchema),
  documents: z.array(documentSchema),
});

const staffViewSchema = z.object({
  ...childFields,
  id: z.string(),
  status: z.enum(STATUSES),
  contactEmail: z.string(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  familyMessage: z.string().nullable(),
  reviewNotes: z.string().nullable(),
  studentId: z.string().nullable(),
  missing: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  parents: z.array(parentSchema),
  documents: z.array(documentSchema),
});

const summarySchema = z.object({
  id: z.string(),
  status: z.enum(STATUSES),
  studentName: z.string(),
  gradeApplying: z.string().nullable(),
  schoolYear: z.string().nullable(),
  contactEmail: z.string(),
  parents: z.string(),
  documentCount: z.number(),
  submittedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  studentId: z.string().nullable(),
});

type FullApplication = AdmissionApplication & {
  parents: AdmissionParent[];
  documents: AdmissionDocument[];
  decidedBy?: { firstName: string; lastName: string } | null;
};

const withAll = {
  parents: { orderBy: { position: "asc" as const } },
  documents: { orderBy: { createdAt: "asc" as const } },
};

const iso = (d: Date | null) => d?.toISOString() ?? null;
const dayOnly = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

function childView(a: FullApplication) {
  return {
    firstName: a.firstName,
    middleName: a.middleName,
    lastName: a.lastName,
    preferredName: a.preferredName,
    birthDate: dayOnly(a.birthDate),
    gender: a.gender,
    gradeApplying: a.gradeApplying,
    schoolYear: a.schoolYear,
    currentSchool: a.currentSchool,
    currentGrade: a.currentGrade,
    primaryLanguage: a.primaryLanguage,
    otherLanguages: a.otherLanguages,
    ethnicity: a.ethnicity,
    addressLine1: a.addressLine1,
    addressLine2: a.addressLine2,
    city: a.city,
    state: a.state,
    postalCode: a.postalCode,
    medicalNotes: a.medicalNotes,
    learningSupport: a.learningSupport,
    familyNotes: a.familyNotes,
    parents: a.parents.map((p) => ({
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      relationship: p.relationship,
      email: p.email,
      phone: p.phone,
      employer: p.employer,
      occupation: p.occupation,
      sameAddress: p.sameAddress,
      addressLine1: p.addressLine1,
      addressLine2: p.addressLine2,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
      livesWithStudent: p.livesWithStudent,
      hasCustody: p.hasCustody,
      isPrimaryContact: p.isPrimaryContact,
    })),
    documents: a.documents.map((d) => ({
      id: d.id,
      kind: d.kind,
      description: d.description,
      fileName: d.fileName,
      contentType: d.contentType,
      sizeBytes: d.sizeBytes,
      createdAt: d.createdAt.toISOString(),
      addedAfterSubmit: a.submittedAt !== null && d.createdAt > a.submittedAt,
    })),
    missing: missingForSubmit(a, a.parents),
  };
}

function familyView(a: FullApplication) {
  return {
    ...childView(a),
    status: familyStatus(a.status),
    contactEmail: a.contactEmail,
    canEdit: familyCanEdit(a.status),
    canUpload: familyCanUpload(a.status),
    submittedAt: iso(a.submittedAt),
    familyMessage: a.status === "DRAFT" ? a.familyMessage : null,
  };
}

function staffView(a: FullApplication) {
  return {
    ...childView(a),
    id: a.id,
    status: a.status,
    contactEmail: a.contactEmail,
    submittedAt: iso(a.submittedAt),
    decidedAt: iso(a.decidedAt),
    decidedBy: a.decidedBy ? `${a.decidedBy.firstName} ${a.decidedBy.lastName}` : null,
    familyMessage: a.familyMessage,
    reviewNotes: a.reviewNotes,
    studentId: a.studentId,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

/// The school a public visitor is applying to. The gradebook runs one school per deployment.
async function theSchool() {
  const school = await prisma.school.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  if (!school) throw new AppError(503, "Service Unavailable", "Admissions are not open yet");
  return school;
}

const applyUrl = (token: string) => `${env.APP_URL.replace(/\/$/, "")}/apply#${token}`;

/// The family's application from the secret their page sends, or a refusal that says nothing
/// about whether such an application exists.
async function fromToken(request: FastifyRequest) {
  const header = request.headers["x-application-token"];
  const token = Array.isArray(header) ? header[0] : header;
  if (!looksLikeToken(token)) throw notFound("Application");
  const application = await prisma.admissionApplication.findUnique({
    where: { tokenHash: hashApplicationToken(token) },
    include: withAll,
  });
  if (!application) {
    throw new AppError(404, "Not Found", "This link no longer works. Ask for a new one from the admissions page.");
  }
  return application;
}

function checkPublicForm(request: FastifyRequest) {
  const header = request.headers["x-form-token"];
  const problem = checkFormToken(Array.isArray(header) ? header[0] : header);
  if (problem) {
    throw badRequest(
      problem === "expired"
        ? "This page has been open too long. Reload it and try again."
        : problem === "too-fast"
          ? "That was too quick. Wait a moment and try again."
          : "Reload this page and try again.",
    );
  }
}

async function emailLinks(
  log: FastifyBaseLogger,
  to: string,
  schoolName: string,
  links: { child: string; url: string }[],
  started: boolean,
) {
  const intro = started
    ? `Thank you for starting an application to ${schoolName}. Use this link to come back to it: it saves as you go, and you can finish it on any device.`
    : `Here ${links.length === 1 ? "is the link" : "are the links"} to your application${links.length === 1 ? "" : "s"} to ${schoolName}. Any link we sent you before no longer works.`;
  const lines = links.map((l) => `${l.child}\n${l.url}`);
  const html = `<!doctype html><html><body style="margin:0;background:#f1f1e6;font-family:Raleway,system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #d6d1c7;border-radius:10px;padding:24px">
<tr><td><h1 style="margin:0 0 8px;font-size:18px;color:#073336">${escapeHtml(schoolName)} admissions</h1>
<p style="margin:0 0 12px;color:#4a4540;font-size:14px">${escapeHtml(intro)}</p>
${links
  .map(
    (l) =>
      `<p style="margin:0 0 10px"><a href="${escapeHtml(l.url)}" style="color:#073336;font-weight:600">${escapeHtml(l.child)}</a></p>`,
  )
  .join("")}
<p style="margin:12px 0 0;color:#4a4540;font-size:13px">Keep this email private: anyone with the link can open the application.</p>
</td></tr></table></td></tr></table></body></html>`;
  await sendMail(
    {
      to,
      subject: `Your application to ${schoolName}`,
      text: [intro, "", ...lines, "", "Keep this email private: anyone with the link can open the application."].join("\n"),
      html,
    },
    log,
  );
}

const childName = (a: { firstName: string; lastName: string }) =>
  `${a.firstName} ${a.lastName}`.trim() || "Your application";

/// Each active administrator is told in the app, and by email unless they have turned email off.
async function tellTheOffice(log: FastifyBaseLogger, application: FullApplication) {
  const admins = await prisma.user.findMany({
    where: { schoolId: application.schoolId, role: "ADMIN", isActive: true },
    select: { id: true, email: true, preferences: { select: { emailEnabled: true } } },
  });
  const who = childName(application);
  const title = `Admissions: ${who} applied${application.gradeApplying ? ` for grade ${application.gradeApplying}` : ""}`;
  const body = `${application.parents.map((p) => `${p.firstName} ${p.lastName}`).join(" & ")} submitted an application${
    application.schoolYear ? ` for ${application.schoolYear}` : ""
  } with ${application.documents.length} document${application.documents.length === 1 ? "" : "s"}.`;
  const path = `/admissions/${application.id}`;

  for (const admin of admins) {
    await prisma.notification.upsert({
      where: { userId_dedupeKey: { userId: admin.id, dedupeKey: `admission:${application.id}:${application.submittedAt?.toISOString()}` } },
      create: {
        userId: admin.id,
        type: "ADMISSION_SUBMITTED",
        title,
        body,
        link: path,
        dedupeKey: `admission:${application.id}:${application.submittedAt?.toISOString()}`,
      },
      update: {},
    });
    if (admin.preferences?.emailEnabled === false) continue;
    try {
      await sendMail(
        {
          to: await recipientsFor(admin.id, admin.email),
          subject: title,
          // No details of the child in an email: the application is read in the gradebook.
          text: `${body}\n\nRead it in the gradebook: ${env.APP_URL.replace(/\/$/, "")}${path}`,
        },
        log,
      );
    } catch (error) {
      log.error({ err: error, applicationId: application.id }, "admissions: office email failed");
    }
  }
}

/// Reads an upload of supporting documents: one kind and description for all the files sent together.
async function readDocuments(request: FastifyRequest) {
  const fields: Record<string, string> = {};
  const files: { name: string; contentType: string; data: Buffer }[] = [];
  const parts = request.parts({
    limits: { fileSize: ADMISSION_LIMITS.fileBytes, files: ADMISSION_LIMITS.filesPerUpload + 1, fields: 5 },
  });
  for await (const part of parts) {
    if (part.type === "field") {
      if (typeof part.value === "string") fields[part.fieldname] = part.value;
      continue;
    }
    if (!part.filename) {
      await part.toBuffer().catch(() => undefined);
      continue;
    }
    const shown = oneLine(part.filename, 80);
    if (files.length >= ADMISSION_LIMITS.filesPerUpload) {
      throw badRequest(`Upload at most ${ADMISSION_LIMITS.filesPerUpload} files at a time`);
    }
    const contentType = contentTypeFor(part.filename);
    if (!contentType) throw badRequest(`"${shown}" is not a type we accept. Use a PDF, a photo or a document.`);
    const data = await part.toBuffer();
    if (part.file.truncated) {
      throw new AppError(413, "Payload Too Large", `"${shown}" is larger than ${humanSize(ADMISSION_LIMITS.fileBytes)}`);
    }
    if (data.length === 0) throw badRequest(`"${shown}" is empty`);
    files.push({ name: safeFilename(part.filename), contentType, data });
  }
  return { fields, files };
}

async function storeDocuments(request: FastifyRequest, application: FullApplication) {
  if (!fileStoreReady()) {
    throw new AppError(503, "Service Unavailable", "Document uploads are not set up yet. Email them to the office instead.");
  }
  if (!request.isMultipart()) throw badRequest("Send the files as a form upload");

  const { fields, files } = await readDocuments(request);
  const kind = z.enum(KINDS).safeParse(fields.kind);
  if (!kind.success) throw badRequest("Say what kind of document this is");
  if (files.length === 0) throw badRequest("Choose a file to upload");
  const description = fields.description ? oneLine(fields.description, 200) || null : null;

  const already = application.documents.length;
  const bytes = application.documents.reduce((sum, d) => sum + d.sizeBytes, 0);
  if (already + files.length > ADMISSION_LIMITS.documents) {
    throw badRequest(`An application can hold at most ${ADMISSION_LIMITS.documents} documents`);
  }
  if (bytes + files.reduce((sum, f) => sum + f.data.length, 0) > ADMISSION_LIMITS.totalBytes) {
    throw badRequest(`An application can hold at most ${humanSize(ADMISSION_LIMITS.totalBytes)} of documents`);
  }

  for (const file of files) {
    const id = randomUUID();
    // Nothing about the child in the key: a listing of the bucket shows only ids.
    const key = `admissions/${application.id}/${id}-${file.name}`;
    await putFile(key, file.data, file.contentType);
    await prisma.admissionDocument.create({
      data: {
        id,
        applicationId: application.id,
        kind: kind.data as AdmissionDocument["kind"],
        description,
        fileKey: key,
        fileName: file.name,
        contentType: file.contentType,
        sizeBytes: file.data.length,
      },
    });
  }
}

function parentRows(parents: z.infer<typeof applicationInput>["parents"]) {
  // Somebody is the one the school calls first. If the family did not say, it is the first listed.
  const primary = Math.max(0, parents.findIndex((p) => p.isPrimaryContact));
  return parents.map((p, position) => ({ ...p, position, isPrimaryContact: position === primary }));
}

function temporaryPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return [...randomBytes(12)].map((b) => alphabet[b % alphabet.length]).join("");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// The family's half: public, no account
// ---------------------------------------------------------------------------

export const admissionsPublicRoutes: FastifyPluginAsyncZod = async (app) => {
  // Never cached anywhere: these answers hold a child's details.
  app.addHook("onSend", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });

  app.get(
    "/apply/form",
    {
      schema: {
        tags: ["admissions"],
        summary: "What the admissions form offers, and a token to start one with (public)",
        response: {
          200: z.object({
            schoolName: z.string(),
            grades: z.array(z.string()),
            schoolYears: z.array(z.string()),
            documentKinds: z.array(z.object({ value: z.string(), label: z.string() })),
            limits: z.object({
              filesPerUpload: z.number(),
              fileBytes: z.number(),
              documents: z.number(),
              extensions: z.array(z.string()),
            }),
            uploadsEnabled: z.boolean(),
            formToken: z.string(),
          }),
        },
      },
    },
    async () => {
      const school = await theSchool();
      return {
        schoolName: school.name,
        grades: GRADES,
        schoolYears: applicableSchoolYears(),
        documentKinds: DOCUMENT_KINDS,
        limits: {
          filesPerUpload: ADMISSION_LIMITS.filesPerUpload,
          fileBytes: ADMISSION_LIMITS.fileBytes,
          documents: ADMISSION_LIMITS.documents,
          extensions: ALLOWED_EXTENSIONS,
        },
        uploadsEnabled: fileStoreReady(),
        formToken: makeFormToken(),
      };
    },
  );

  app.post(
    "/apply/start",
    {
      schema: {
        tags: ["admissions"],
        summary: "Start an application; returns the secret for the family's link (public)",
        body: z.object({
          firstName: z.string().trim().min(1, "Enter your first name").max(80),
          lastName: z.string().trim().min(1, "Enter your last name").max(80),
          email: z.string().trim().toLowerCase().email("Check your email address").max(200),
          relationship: z.string().trim().max(40).optional(),
          /// Never shown to a person; a bot that fills in everything fills this in too.
          website: z.string().optional(),
        }),
        response: { 201: z.object({ token: z.string() }), 400: errorSchema, 429: errorSchema },
      },
    },
    async (request, reply) => {
      checkPublicForm(request);
      if (tooManySubmissions(`admissions-start:${request.ip}`, Date.now(), 10)) {
        throw new AppError(429, "Too Many Requests", "Too many applications from this device. Try again later.");
      }
      const { token, tokenHash } = newApplicationToken();
      if (request.body.website) {
        request.log.warn({ ip: request.ip }, "admissions: honeypot filled, nothing saved");
        return reply.code(201).send({ token });
      }
      const school = await theSchool();
      const { firstName, lastName, email, relationship } = request.body;
      await prisma.admissionApplication.create({
        data: {
          schoolId: school.id,
          tokenHash,
          contactEmail: email,
          // The child's last name is usually the parent's; the family can change it.
          lastName,
          parents: {
            create: {
              firstName,
              lastName,
              email,
              relationship: relationship?.trim() || null,
              isPrimaryContact: true,
            },
          },
        },
      });
      try {
        await emailLinks(request.log, email, school.name, [{ child: "Your application", url: applyUrl(token) }], true);
      } catch (error) {
        request.log.error({ err: error }, "admissions: link email failed");
      }
      return reply.code(201).send({ token });
    },
  );

  app.post(
    "/apply/resend",
    {
      schema: {
        tags: ["admissions"],
        summary: "Email fresh links to the applications started with an address (public)",
        description: "Always answers the same way, so it cannot be used to learn who has applied.",
        body: z.object({ email: z.string().trim().toLowerCase().email("Check your email address").max(200), website: z.string().optional() }),
        response: { 204: z.null(), 400: errorSchema, 429: errorSchema },
      },
    },
    async (request, reply) => {
      checkPublicForm(request);
      if (tooManySubmissions(`admissions-resend:${request.ip}`, Date.now(), 5)) {
        throw new AppError(429, "Too Many Requests", "Too many requests from this device. Try again later.");
      }
      if (request.body.website) return reply.code(204).send(null);

      const open = await prisma.admissionApplication.findMany({
        where: { contactEmail: request.body.email, status: { notIn: ["WITHDRAWN", "DECLINED", "ENROLLED"] } },
        select: { id: true, firstName: true, lastName: true, school: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      });
      if (open.length > 0) {
        // Only the hash of a link is kept, so the old link cannot be sent again: a new one replaces it.
        const links: { child: string; url: string }[] = [];
        for (const application of open) {
          const fresh = newApplicationToken();
          await prisma.admissionApplication.update({ where: { id: application.id }, data: { tokenHash: fresh.tokenHash } });
          links.push({ child: childName(application), url: applyUrl(fresh.token) });
        }
        try {
          await emailLinks(request.log, request.body.email, open[0]!.school.name, links, false);
        } catch (error) {
          request.log.error({ err: error }, "admissions: resend email failed");
        }
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/apply/application",
    {
      schema: {
        tags: ["admissions"],
        summary: "The family's own application (secret in X-Application-Token)",
        response: { 200: familyViewSchema, 404: errorSchema },
      },
    },
    async (request) => familyView(await fromToken(request)),
  );

  app.put(
    "/apply/application",
    {
      schema: {
        tags: ["admissions"],
        summary: "Save the family's application as it stands (a draft only)",
        body: applicationInput,
        response: { 200: familyViewSchema, 400: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const application = await fromToken(request);
      if (!familyCanEdit(application.status)) {
        throw conflict("This application has been submitted, so it can no longer be changed here. Contact the office to change it.");
      }
      const { parents, ...child } = request.body;
      const saved = await prisma.$transaction(async (tx) => {
        await tx.admissionParent.deleteMany({ where: { applicationId: application.id } });
        return tx.admissionApplication.update({
          where: { id: application.id },
          data: { ...child, parents: { create: parentRows(parents) } },
          include: withAll,
        });
      });
      return familyView(saved);
    },
  );

  app.post(
    "/apply/application/documents",
    {
      schema: {
        tags: ["admissions"],
        summary: "Upload supporting documents (multipart: kind, description, files)",
        response: { 201: familyViewSchema, 400: errorSchema, 404: errorSchema, 409: errorSchema, 413: errorSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
      const application = await fromToken(request);
      if (!familyCanUpload(application.status)) throw conflict("Documents can no longer be added to this application");
      if (tooManySubmissions(`admissions-upload:${request.ip}`, Date.now(), 60)) {
        throw new AppError(429, "Too Many Requests", "Too many uploads from this device. Try again later.");
      }
      await storeDocuments(request, application);
      const saved = await prisma.admissionApplication.findUniqueOrThrow({ where: { id: application.id }, include: withAll });
      return reply.code(201).send(familyView(saved));
    },
  );

  app.delete(
    "/apply/application/documents/:documentId",
    {
      schema: {
        tags: ["admissions"],
        summary: "Remove a document the family uploaded (a draft only)",
        params: z.object({ documentId: z.string().uuid() }),
        response: { 200: familyViewSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const application = await fromToken(request);
      if (!familyCanEdit(application.status)) {
        throw conflict("A submitted application's documents stay with it. Contact the office to remove one.");
      }
      const document = application.documents.find((d) => d.id === request.params.documentId);
      if (!document) throw notFound("Document");
      await prisma.admissionDocument.delete({ where: { id: document.id } });
      await deleteFile(document.fileKey).catch((error) =>
        request.log.error({ err: error, key: document.fileKey }, "admissions: could not delete a removed document's file"),
      );
      const saved = await prisma.admissionApplication.findUniqueOrThrow({ where: { id: application.id }, include: withAll });
      return familyView(saved);
    },
  );

  app.post(
    "/apply/application/submit",
    {
      schema: {
        tags: ["admissions"],
        summary: "Hand the application to the office",
        response: { 200: familyViewSchema, 404: errorSchema, 409: errorSchema, 422: errorSchema },
      },
    },
    async (request) => {
      const application = await fromToken(request);
      if (!familyCanEdit(application.status)) throw conflict("This application has already been submitted");
      const missing = missingForSubmit(application, application.parents);
      if (missing.length > 0) {
        throw new AppError(422, "Unprocessable Entity", `Still to fill in: ${missing.join("; ")}`);
      }
      const saved = await prisma.admissionApplication.update({
        where: { id: application.id },
        data: { status: "SUBMITTED", submittedAt: new Date(), familyMessage: null },
        include: withAll,
      });

      try {
        await tellTheOffice(request.log, saved);
      } catch (error) {
        request.log.error({ err: error, applicationId: saved.id }, "admissions: could not tell the office");
      }
      try {
        const school = await prisma.school.findUniqueOrThrow({ where: { id: saved.schoolId }, select: { name: true } });
        await sendMail(
          {
            to: saved.contactEmail,
            subject: `We received ${childName(saved)}'s application`,
            text: `Thank you. ${school.name} has received the application for ${childName(saved)}. The admissions office will be in touch.\n\nYou can still send supporting documents with the link we sent you before.`,
          },
          request.log,
        );
      } catch (error) {
        request.log.error({ err: error }, "admissions: confirmation email failed");
      }
      return familyView(saved);
    },
  );
};

// ---------------------------------------------------------------------------
// The office's half: administrators only
// ---------------------------------------------------------------------------

export const admissionsStaffRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  const appParam = z.object({ id: z.string().uuid() });

  async function load(schoolId: string, id: string) {
    const application = await prisma.admissionApplication.findFirst({
      where: { id, schoolId },
      include: { ...withAll, decidedBy: { select: { firstName: true, lastName: true } } },
    });
    if (!application) throw notFound("Application");
    return application;
  }

  app.get(
    "/admissions",
    {
      schema: {
        tags: ["admissions"],
        summary: "Every application in the school",
        security: [{ bearerAuth: [] }],
        /// The application a student came in through, for a link from their profile.
        querystring: z.object({ studentId: z.string().uuid().optional() }),
        response: { 200: z.object({ applications: z.array(summarySchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const rows = await prisma.admissionApplication.findMany({
        where: { schoolId: request.caller.schoolId, studentId: request.query.studentId },
        include: { parents: { orderBy: { position: "asc" } }, _count: { select: { documents: true } } },
        orderBy: [{ submittedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
      });
      return {
        applications: rows.map((a) => ({
          id: a.id,
          status: a.status,
          studentName: `${a.lastName}${a.firstName ? `, ${a.firstName}` : ""}`.trim() || "(no name yet)",
          gradeApplying: a.gradeApplying,
          schoolYear: a.schoolYear,
          contactEmail: a.contactEmail,
          parents: a.parents.map((p) => `${p.firstName} ${p.lastName}`.trim()).join(", "),
          documentCount: a._count.documents,
          submittedAt: iso(a.submittedAt),
          createdAt: a.createdAt.toISOString(),
          updatedAt: a.updatedAt.toISOString(),
          studentId: a.studentId,
        })),
      };
    },
  );

  app.get(
    "/admissions/:id",
    {
      schema: {
        tags: ["admissions"],
        summary: "One application, with the office's notes",
        security: [{ bearerAuth: [] }],
        params: appParam,
        response: { 200: staffViewSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      return staffView(await load(request.caller.schoolId, request.params.id));
    },
  );

  app.patch(
    "/admissions/:id",
    {
      schema: {
        tags: ["admissions"],
        summary: "Move an application on, or keep notes on it",
        description:
          "Setting the status to DRAFT sends it back to the family to change, with `familyMessage` shown to them. ENROLLED is set only by enrolling.",
        security: [{ bearerAuth: [] }],
        params: appParam,
        body: z.object({
          status: z.enum(STATUSES).optional(),
          reviewNotes: z.string().max(10000).nullable().optional(),
          familyMessage: z.string().max(2000).nullable().optional(),
        }),
        response: { 200: staffViewSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const current = await load(request.caller.schoolId, request.params.id);
      const { status, reviewNotes, familyMessage } = request.body;
      const data: Prisma.AdmissionApplicationUpdateInput = {};
      if (reviewNotes !== undefined) data.reviewNotes = reviewNotes?.trim() || null;
      if (familyMessage !== undefined) data.familyMessage = familyMessage?.trim() || null;
      if (status && status !== current.status) {
        if (!canMoveTo(current.status, status)) {
          throw badRequest(status === "ENROLLED" ? "Use Enroll to make the student's records" : "An enrolled student's application stays enrolled");
        }
        data.status = status;
        if (["ACCEPTED", "WAITLISTED", "DECLINED"].includes(status)) {
          data.decidedAt = new Date();
          data.decidedBy = { connect: { id: request.caller.id } };
        }
        if (status === "DRAFT") data.submittedAt = null;
      }
      // Sent back for changes: the family needs a way back in, and only the hash of their old link
      // is kept, so they are emailed a new one with the office's message.
      const reopened = status === "DRAFT" && current.status !== "DRAFT";
      const fresh = reopened ? newApplicationToken() : null;
      if (fresh) data.tokenHash = fresh.tokenHash;
      const saved = await prisma.admissionApplication.update({
        where: { id: current.id },
        data,
        include: { school: { select: { name: true } } },
      });
      if (fresh) {
        const message = saved.familyMessage ? `

The office says: ${saved.familyMessage}` : "";
        try {
          await sendMail(
            {
              to: saved.contactEmail,
              subject: `Please update ${childName(saved)}'s application`,
              text: `${saved.school.name} has sent ${childName(saved)}'s application back to you to change something.${message}

Open it here, change what is needed and submit it again:
${applyUrl(fresh.token)}

Any link we sent you before no longer works. Keep this email private: anyone with the link can open the application.`,
            },
            request.log,
          );
        } catch (error) {
          request.log.error({ err: error, applicationId: saved.id }, "admissions: reopen email failed");
        }
      }
      return staffView(await load(request.caller.schoolId, current.id));
    },
  );

  app.delete(
    "/admissions/:id",
    {
      schema: {
        tags: ["admissions"],
        summary: "Delete an application and its documents for good",
        security: [{ bearerAuth: [] }],
        params: appParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const application = await load(request.caller.schoolId, request.params.id);
      if (application.status === "ENROLLED") {
        throw conflict("This child is enrolled: their application is part of their record and is kept");
      }
      await prisma.admissionApplication.delete({ where: { id: application.id } });
      for (const document of application.documents) {
        await deleteFile(document.fileKey).catch((error) =>
          request.log.error({ err: error, key: document.fileKey }, "admissions: could not delete a document's file"),
        );
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/admissions/:id/documents/:documentId",
    {
      schema: {
        tags: ["admissions"],
        summary: "Download one supporting document",
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid(), documentId: z.string().uuid() }),
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const document = await prisma.admissionDocument.findFirst({
        where: {
          id: request.params.documentId,
          application: { id: request.params.id, schoolId: request.caller.schoolId },
        },
      });
      if (!document) throw notFound("Document");
      const data = await getFile(document.fileKey);
      return reply
        .header("Content-Type", document.contentType)
        .header("Content-Disposition", `attachment; filename="${document.fileName}"`)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(data);
    },
  );

  app.post(
    "/admissions/:id/enroll",
    {
      schema: {
        tags: ["admissions"],
        summary: "Make an accepted child a student, with an account for each parent",
        description:
          "Creates the student record and links each parent who gave an email address, using their existing account when the address already has one and making a parent account otherwise. New accounts' one-time passwords are returned here, once.",
        security: [{ bearerAuth: [] }],
        params: appParam,
        response: {
          200: z.object({
            studentId: z.string(),
            accounts: z.array(
              z.object({
                name: z.string(),
                username: z.string(),
                email: z.string(),
                temporaryPassword: z.string().nullable(),
              }),
            ),
            skipped: z.array(z.string()),
          }),
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const { schoolId } = request.caller;
      const application = await load(schoolId, request.params.id);
      if (application.status === "ENROLLED") throw conflict("This child is already enrolled");
      if (application.status !== "ACCEPTED") throw conflict("Accept the application before enrolling the child");

      // Accounts are worked out, and passwords hashed, before the transaction: hashing is slow.
      const skipped: string[] = [];
      const plans: {
        parent: AdmissionParent;
        existingId: string | null;
        username: string;
        email: string;
        password: string | null;
        hash: string | null;
      }[] = [];
      const taken = new Set<string>();
      const planned = new Map<string, string>();
      for (const parent of application.parents) {
        const who = `${parent.firstName} ${parent.lastName}`.trim();
        if (!parent.email) {
          skipped.push(`${who} (no email address, so no account)`);
          continue;
        }
        const sharedWith = planned.get(parent.email.toLowerCase());
        if (sharedWith) {
          skipped.push(`${who} (same email address as ${sharedWith}; one account per address)`);
          continue;
        }
        planned.set(parent.email.toLowerCase(), who);
        const existing = await prisma.user.findFirst({
          where: { schoolId, email: { equals: parent.email, mode: "insensitive" }, role: { not: "STUDENT" } },
          orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
          select: { id: true, username: true, email: true },
        });
        if (existing) {
          plans.push({ parent, existingId: existing.id, username: existing.username, email: existing.email, password: null, hash: null });
          continue;
        }
        const username = await firstFreeUsername(
          suggestUsername(parent.email),
          async (candidate) => taken.has(candidate) || (await prisma.user.findUnique({ where: { username: candidate } })) !== null,
        );
        taken.add(username);
        const password = temporaryPassword();
        plans.push({ parent, existingId: null, username, email: parent.email, password, hash: await bcrypt.hash(password, 12) });
      }

      const studentId = await prisma.$transaction(async (tx) => {
        const student = await tx.student.create({
          data: {
            schoolId,
            firstName: application.firstName,
            lastName: application.lastName,
            preferredName: application.preferredName,
            gradeLevel: application.gradeApplying,
            birthDate: application.birthDate,
          },
        });
        const linked = new Set<string>();
        for (const plan of plans) {
          const guardianId =
            plan.existingId ??
            (
              await tx.user.create({
                data: {
                  schoolId,
                  username: plan.username,
                  email: plan.email,
                  firstName: plan.parent.firstName,
                  lastName: plan.parent.lastName,
                  role: "PARENT",
                  passwordHash: plan.hash!,
                  mustChangePassword: true,
                  preferences: { create: {} },
                },
              })
            ).id;
          // Two addresses can lead to one existing account: link it once.
          if (linked.has(guardianId)) continue;
          linked.add(guardianId);
          await tx.guardianship.create({
            data: {
              guardianId,
              studentId: student.id,
              relationship: plan.parent.relationship,
              isPrimary: plan.parent.isPrimaryContact,
              // A parent without custody is on the contact list but does not see grades until
              // the office says so on the People screen.
              canViewGrades: plan.parent.hasCustody,
            },
          });
        }
        await tx.admissionApplication.update({
          where: { id: application.id },
          data: {
            status: "ENROLLED",
            studentId: student.id,
            decidedAt: application.decidedAt ?? new Date(),
            decidedById: application.decidedById ?? request.caller.id,
          },
        });
        return student.id;
      });

      return {
        studentId,
        accounts: plans.map((p) => ({
          name: `${p.parent.firstName} ${p.parent.lastName}`.trim(),
          username: p.username,
          email: p.email,
          temporaryPassword: p.password,
        })),
        skipped,
      };
    },
  );
};
