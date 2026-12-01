import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { env } from "../env.js";
import { s3, ses } from "../lib/aws.js";
import { AppError } from "../lib/errors.js";
import {
  ALLOWED_EXTENSIONS,
  LIMITS,
  checkFormToken,
  contentTypeFor,
  humanSize,
  makeFormToken,
  oneLine,
  safeFilename,
  slug,
  tooManySubmissions,
} from "../lib/dropbox.js";
import { prisma } from "../lib/prisma.js";
import { FAMILY_VISIBLE_ASSIGNMENT } from "../lib/visibility.js";
import { recipientsForTeachers } from "../lib/addresses.js";
import { nameKey } from "../lib/assignmentCode.js";
import { fillAssignmentCodes } from "../lib/assignmentCodeDb.js";

const here = dirname(fileURLToPath(import.meta.url));
// api/public sits next to both api/src and api/dist, so one path serves dev and prod.
const pagePath = resolve(here, "../../public/dropbox.html");

/// Presigned links signed with long-lived keys last at most seven days, which is
/// also how long the instructor has to open the links in the email.
const LINK_SECONDS = 7 * 24 * 60 * 60;

interface StoredFile {
  name: string;
  key: string;
  size: number;
  contentType: string;
}

const fieldsSchema = z.object({
  classId: z.string().uuid("Choose a class"),
  /// A gradebook assignment picked from the list; otherwise `assignment` is free text.
  assignmentId: z.string().uuid("Choose an assignment").optional(),
  studentName: z.string().min(1, "Enter your name").max(100),
  assignment: z.string().max(150).optional(),
  note: z.string().max(1000).optional(),
});

/// The standalone page, served with no login. It lives outside /api so the address
/// a teacher hands out is simply /dropbox.
async function sendDropboxPage(reply: FastifyReply) {
  if (!existsSync(pagePath)) {
    return reply.code(404).send({ error: "Not Found", message: "No such page" });
  }
  return reply
    .type("text/html; charset=utf-8")
    .header("Cache-Control", "no-cache")
    .send(await readFile(pagePath, "utf8"));
}

export async function dropboxPage(app: FastifyInstance) {
  app.get("/dropbox", async (_request, reply) => sendDropboxPage(reply));
}

/// The dropbox has its own address (dropbox.gradebook…), where the front door *is*
/// the upload page rather than the gradebook's sign-in. Hooked in at the root of the
/// app so it wins over the gradebook's own front page.
export function dropboxHostHook(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];
    if (request.hostname.toLowerCase().startsWith("dropbox.") && (path === "/" || path === "/index.html")) {
      return sendDropboxPage(reply);
    }
  });
}

export const dropboxRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/dropbox/classes",
    {
      schema: {
        tags: ["dropbox"],
        summary: "Classes a student can hand homework in to, with their assignments (public)",
        response: {
          200: z.object({
            classes: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                instructorName: z.string(),
                /// The class's published homework that has been assigned, newest due date first. Names and
                /// dates only: the assignment IDs are for teachers and never go out on this page.
                assignments: z.array(
                  z.object({ id: z.string(), name: z.string(), dueOn: z.string().nullable() }),
                ),
              }),
            ),
            limits: z.object({
              files: z.number(),
              fileBytes: z.number(),
              extensions: z.array(z.string()),
            }),
            /// Sent back with the upload; see checkFormToken.
            formToken: z.string(),
          }),
        },
      },
    },
    async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
      // Only what a student needs to pick from: names and dates. Never an email, a
      // roster, a score or a draft — this endpoint has no login.
      const sections = await prisma.courseSection.findMany({
        where: { acceptsHomework: true, isActive: true },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          teachers: {
            where: { teacher: { isActive: true } },
            orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
            select: { teacher: { select: { firstName: true, lastName: true } } },
          },
          gradebooks: {
            where: { isTemplate: false },
            select: {
              assignments: {
                where: {
                  ...FAMILY_VISIBLE_ASSIGNMENT,
                  // Work to hand in: not a test or a final, and not before the day it is assigned.
                  NOT: { category: { planRole: { in: ["TEST", "FINAL"] } } },
                  OR: [{ assignedOn: null }, { assignedOn: { lte: new Date() } }],
                },
                select: { id: true, name: true, dueOn: true, createdAt: true },
              },
            },
          },
        },
      });

      const classes = sections
        .map((section) => ({
          id: section.id,
          name: section.name,
          instructorName: section.teachers
            .map(({ teacher }) => `${teacher.firstName} ${teacher.lastName}`.trim())
            .join(" & "),
          assignments: section.gradebooks
            .flatMap((gradebook) => gradebook.assignments)
            .sort(
              (a, b) =>
                (b.dueOn?.getTime() ?? 0) - (a.dueOn?.getTime() ?? 0) ||
                b.createdAt.getTime() - a.createdAt.getTime(),
            )
            .slice(0, 200)
            .map((a) => ({ id: a.id, name: a.name, dueOn: a.dueOn?.toISOString() ?? null })),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      return {
        classes,
        limits: {
          files: LIMITS.files,
          fileBytes: LIMITS.fileBytes,
          extensions: ALLOWED_EXTENSIONS,
        },
        formToken: makeFormToken(),
      };
    },
  );

  app.post(
    "/dropbox/submissions",
    {
      schema: {
        tags: ["dropbox"],
        summary: "Hand in one or more files for a class (public, multipart)",
        // No body schema: multipart is read and validated by hand below.
        response: {
          201: z.object({
            id: z.string(),
            fileCount: z.number(),
            instructorNotified: z.boolean(),
          }),
        },
      },
    },
    async (request, reply) => {
      if (!env.DROPBOX_BUCKET) {
        throw new AppError(503, "Service Unavailable", "The homework dropbox is not set up yet");
      }
      if (!request.isMultipart()) {
        throw new AppError(400, "Bad Request", "Send the files as a form upload");
      }

      // Before a single byte of the body is read: a script posting straight at this
      // address has no valid token. The messages are for people, so a real visitor
      // whose page sat open too long, or who was very quick, knows what to do.
      const tokenHeader = request.headers["x-dropbox-token"];
      const problem = checkFormToken(Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader);
      if (problem) {
        request.log.warn({ ip: request.ip, problem }, "dropbox: upload refused");
        throw new AppError(
          400,
          "Bad Request",
          problem === "expired"
            ? "This page has been open too long. Reload it and try again."
            : problem === "too-fast"
              ? "That was too quick. Wait a moment and send it again."
              : "Reload this page and try again.",
        );
      }
      const origin = request.headers.origin;
      if (origin && originHostname(origin) !== request.hostname.toLowerCase()) {
        throw new AppError(403, "Forbidden", "Hand homework in from the dropbox page itself");
      }

      if (tooManySubmissions(request.ip)) {
        throw new AppError(429, "Too Many Requests", "Too many uploads from this device. Try again later.");
      }

      const fields: Record<string, string> = {};
      const incoming: { name: string; contentType: string; data: Buffer }[] = [];
      let total = 0;

      const parts = request.parts({
        limits: { fileSize: LIMITS.fileBytes, files: LIMITS.files + 1, fields: 10 },
      });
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
        if (incoming.length >= LIMITS.files) {
          throw new AppError(400, "Bad Request", `You can hand in at most ${LIMITS.files} files at once`);
        }
        const contentType = contentTypeFor(part.filename);
        if (!contentType) {
          throw new AppError(
            400,
            "Bad Request",
            `"${shown}" is not a type we accept. Use a photo, PDF, or document.`,
          );
        }
        const data = await part.toBuffer();
        if (part.file.truncated) {
          throw new AppError(413, "Payload Too Large", `"${shown}" is larger than ${humanSize(LIMITS.fileBytes)}`);
        }
        if (data.length === 0) {
          throw new AppError(400, "Bad Request", `"${shown}" is empty`);
        }
        total += data.length;
        if (total > LIMITS.totalBytes) {
          throw new AppError(413, "Payload Too Large", `Keep the whole upload under ${humanSize(LIMITS.totalBytes)}`);
        }
        incoming.push({ name: safeFilename(part.filename), contentType, data });
      }

      // A hidden field no person ever sees or fills in. A bot that completes every
      // input does, and is told it worked so it learns nothing and tries nothing else.
      if (fields.website) {
        request.log.warn({ ip: request.ip }, "dropbox: honeypot filled, upload discarded");
        return reply.code(201).send({ id: randomUUID(), fileCount: incoming.length, instructorNotified: true });
      }

      const parsed = fieldsSchema.safeParse(fields);
      if (!parsed.success) {
        throw new AppError(400, "Bad Request", parsed.error.issues[0]?.message ?? "Check the form");
      }
      if (incoming.length === 0) {
        throw new AppError(400, "Bad Request", "Choose at least one file to hand in");
      }

      // A class that has switched the dropbox on. Its teachers are accounts (any number
      // of them), never an address typed onto the class.
      const section = await prisma.courseSection.findFirst({
        where: { id: parsed.data.classId, acceptsHomework: true, isActive: true },
        select: {
          id: true,
          name: true,
          teachers: {
            where: { teacher: { isActive: true } },
            select: { teacher: { select: { id: true, email: true } } },
          },
        },
      });
      if (!section) throw new AppError(400, "Bad Request", "That class is not available");

      const className = section.name;
      // Every teacher of the class, at their account address and any extra addresses
      // they have confirmed on their Profile.
      const recipients = await recipientsForTeachers(section.teachers.map(({ teacher }) => teacher));

      const pickedWhere = {
        id: parsed.data.assignmentId,
        ...FAMILY_VISIBLE_ASSIGNMENT,
        gradebook: { sectionId: section.id, isTemplate: false },
      };
      let picked: { id: string; name: string; code: string | null } | null = null;
      if (parsed.data.assignmentId) {
        picked = await prisma.assignment.findFirst({ where: pickedWhere, select: { id: true, name: true, code: true } });
        if (!picked) throw new AppError(400, "Bad Request", "That assignment is not available");
        if (!picked.code) {
          // An assignment from before IDs existed, or made a moment ago: give it its ID now.
          await fillAssignmentCodes(section.id);
          picked = await prisma.assignment.findFirst({ where: pickedWhere, select: { id: true, name: true, code: true } });
          if (!picked) throw new AppError(400, "Bad Request", "That assignment is not available");
        }
      }

      const studentName = oneLine(parsed.data.studentName, 100);
      if (!studentName) throw new AppError(400, "Bad Request", "Enter your name");
      const assignment = picked
        ? picked.name
        : parsed.data.assignment
          ? oneLine(parsed.data.assignment, 150) || null
          : null;
      const note = parsed.data.note?.trim().slice(0, 1000) || null;

      // The page is public, so the student's name is typed, not chosen from a roster. It counts as
      // a child in the class only if it matches one exactly (case, spacing and punctuation aside).
      // The student is never told whether it did, so the page cannot be used to test for names.
      const student = await findEnrolledStudent(section.id, studentName);

      const submissionId = randomUUID();
      const day = new Date().toISOString().slice(0, 10);
      // Filed by class, then assignment ID, then student, so the scans of one assignment sit
      // together and match the folder of the same name on the teacher's own computer.
      const prefix = [
        slug(className),
        picked?.code ?? "unfiled",
        nameKey(studentName) ? slug(nameKey(studentName)) : "student",
        `${day}_${submissionId}`,
      ].join("/");

      const stored: StoredFile[] = [];
      for (const [index, file] of incoming.entries()) {
        const key = `${prefix}/${index + 1}-${file.name}`;
        await s3.send(
          new PutObjectCommand({
            Bucket: env.DROPBOX_BUCKET,
            Key: key,
            Body: file.data,
            ContentType: file.contentType,
            Metadata: {
              student: encodeURIComponent(studentName),
              ...(picked?.code ? { "assignment-code": picked.code } : {}),
            },
          }),
        );
        stored.push({ name: file.name, key, size: file.data.length, contentType: file.contentType });
      }

      // The record exists before the email is tried, so a failed notification
      // leaves the work findable instead of lost.
      await prisma.dropboxSubmission.create({
        data: {
          id: submissionId,
          sectionId: section.id,
          assignmentId: picked?.id ?? null,
          assignmentCode: picked?.code ?? null,
          studentName,
          studentId: student?.id ?? null,
          assignment,
          note,
          files: stored as unknown as object,
        },
      });

      // The work is in and nobody has marked it: the gradebook's own "handed in, not
      // marked yet" flag, which feeds the pending queue and tells families it arrived.
      // Set even if the assignment was already marked, since a late hand-in is exactly
      // when the teacher needs to look again. One already waiting keeps its old date.
      if (picked) {
        await prisma.assignment.updateMany({
          where: { id: picked.id, pendingSince: null },
          data: { pendingSince: new Date() },
        });
      }

      let instructorNotified = false;
      try {
        await notifyInstructor({
          className,
          recipients,
          studentName,
          assignment,
          assignmentCode: picked?.code ?? null,
          rosterMatch: student !== null,
          note,
          files: stored,
          markedPending: picked !== null,
        });
        await prisma.dropboxSubmission.update({
          where: { id: submissionId },
          data: { notifiedAt: new Date() },
        });
        instructorNotified = true;
      } catch (error) {
        request.log.error({ err: error, submissionId }, "dropbox: instructor email failed");
      }

      return reply.code(201).send({ id: submissionId, fileCount: stored.length, instructorNotified });
    },
  );
};

async function notifyInstructor(options: {
  className: string;
  /// Every teacher of the class: their account address and any confirmed extras.
  recipients: string[];
  studentName: string;
  assignment: string | null;
  /// The picked assignment's ID. For the teacher's email only.
  assignmentCode: string | null;
  /// Whether the typed name is exactly a child enrolled in the class.
  rosterMatch: boolean;
  note: string | null;
  files: StoredFile[];
  /// The student picked a gradebook assignment, which is now waiting to be marked.
  markedPending: boolean;
}) {
  const { className, recipients, studentName, assignment, assignmentCode, rosterMatch, note, files, markedPending } = options;
  if (recipients.length === 0) throw new Error(`no teacher with an email on ${className}`);

  const links = await Promise.all(
    files.map(async (file) => ({
      ...file,
      url: await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: env.DROPBOX_BUCKET,
          Key: file.key,
          // Always a download, never rendered in the browser from our bucket.
          ResponseContentDisposition: `attachment; filename="${file.name}"`,
        }),
        { expiresIn: LINK_SECONDS },
      ),
    })),
  );

  const expires = new Date(Date.now() + LINK_SECONDS * 1000).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Chicago",
  });
  const homeworkUrl = `${env.APP_URL.replace(/\/$/, "")}/homework`;
  const expiryNote = `The file links in this email expire on ${expires} (7 days). After that, sign in to the gradebook and open Homework to view this and all other submissions: ${homeworkUrl}`;

  const count = `${files.length} file${files.length === 1 ? "" : "s"}`;
  const subject = `New homework: ${studentName} - ${className}${assignment ? ` (${assignment})` : ""}`;

  const text = [
    `${studentName} handed in ${count} for ${className}.`,
    assignment ? `Assignment: ${assignment}${assignmentCode ? ` [${assignmentCode}]` : ""}` : null,
    rosterMatch ? null : `The name "${studentName}" does not match anyone enrolled in ${className}. Check the spelling before filing it.`,
    note ? `Note: ${note}` : null,
    markedPending ? "In the gradebook, that assignment is now marked as handed in, waiting to be marked." : null,
    "",
    ...links.map((l) => `${l.name} (${humanSize(l.size)})\n${l.url}`),
    "",
    expiryNote,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  const rows = links
    .map(
      (l) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #d6d1c7">` +
        `<a href="${escapeHtml(l.url)}" style="color:#073336;font-weight:600">${escapeHtml(l.name)}</a>` +
        ` <span style="color:#4a4540;font-size:13px">${humanSize(l.size)}</span></td></tr>`,
    )
    .join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f1f1e6;font-family:Raleway,system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #d6d1c7;border-radius:10px;padding:24px">
<tr><td><h1 style="margin:0 0 4px;font-size:18px;color:#073336">New homework from ${escapeHtml(studentName)}</h1>
<p style="margin:0 0 4px;color:#4a4540;font-size:14px">${escapeHtml(className)} &middot; ${count}</p>
${assignment ? `<p style="margin:0 0 4px;color:#4a4540;font-size:14px">Assignment: ${escapeHtml(assignment)}${assignmentCode ? ` <span style="font-family:monospace">[${escapeHtml(assignmentCode)}]</span>` : ""}</p>` : ""}
${rosterMatch ? "" : `<p style="margin:8px 0 0;color:#b91c1c;font-size:13px">The name &ldquo;${escapeHtml(studentName)}&rdquo; does not match anyone enrolled in ${escapeHtml(className)}. Check the spelling before filing it.</p>`}
${note ? `<p style="margin:12px 0 0;color:#1a1a18;font-size:14px;white-space:pre-wrap">${escapeHtml(note)}</p>` : ""}
${markedPending ? `<p style="margin:12px 0 0;color:#4a4540;font-size:13px">In the gradebook, that assignment is now marked as handed in, waiting to be marked.</p>` : ""}
</td></tr>
<tr><td style="padding-top:12px"><table role="presentation" width="100%">${rows}</table></td></tr>
<tr><td style="padding-top:16px;color:#4a4540;font-size:13px">The file links in this email <strong>expire on ${escapeHtml(expires)}</strong> (7 days). After that, <a href="${escapeHtml(homeworkUrl)}" style="color:#073336">sign in to the gradebook and open Homework</a> to view this and all other submissions.</td></tr>
</table></td></tr></table></body></html>`;

  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: env.DROPBOX_MAIL_FROM,
      Destination: { ToAddresses: recipients },
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: "UTF-8" },
          Body: {
            Text: { Data: text, Charset: "UTF-8" },
            Html: { Data: html, Charset: "UTF-8" },
          },
        },
      },
    }),
  );
}

/// The one child enrolled in the class whose name is `typed`, or null. A name matches as
/// "First Last", "Preferred Last" or "Last, First", ignoring case, accents, spacing and
/// punctuation and nothing else: "Joe" is not "Joseph". Two children with the same name match
/// nobody, rather than the wrong one.
export async function findEnrolledStudent(sectionId: string, typed: string) {
  const want = nameKey(typed);
  if (!want) return null;
  const rows = await prisma.enrollment.findMany({
    where: { sectionId, droppedOn: null, student: { isActive: true } },
    select: { student: { select: { id: true, firstName: true, lastName: true, preferredName: true } } },
  });
  const hits = new Set<string>();
  for (const { student: s } of rows) {
    const firsts = [s.firstName, s.preferredName].filter((n): n is string => !!n);
    for (const first of firsts) {
      if (nameKey(`${first} ${s.lastName}`) === want || nameKey(`${s.lastName} ${first}`) === want) hits.add(s.id);
    }
  }
  return hits.size === 1 ? { id: [...hits][0]! } : null;
}

/// The host a browser says the page came from. Anything that is not a URL (a
/// sandboxed frame sends the word "null") matches nothing.
function originHostname(origin: string) {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
