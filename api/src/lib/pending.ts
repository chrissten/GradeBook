import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./prisma.js";
import { env } from "../env.js";
import { digestHtml, sendMail } from "./mailer.js";
import { recipientsFor } from "./addresses.js";
import { dayStamp, localHour } from "./clock.js";
import { findPendingAssignmentsFor, findPendingFor } from "../routes/scores.js";

export interface SweepResult {
  teachersChecked: number;
  notificationsCreated: number;
  emailsSent: number;
}

/// Raises the pending notifications. Runs hourly and does its own filtering
/// rather than being scheduled per teacher: each teacher picks the hour their
/// digest arrives, and a weekly digest goes out on Mondays.
///
/// `force` ignores the clock, which is what the "send me this now" endpoint uses.
export async function runPendingSweep(
  log: FastifyBaseLogger,
  options: { force?: boolean; userId?: string } = {},
): Promise<SweepResult> {
  const result: SweepResult = { teachersChecked: 0, notificationsCreated: 0, emailsSent: 0 };

  const teachers = await prisma.user.findMany({
    where: {
      id: options.userId,
      isActive: true,
      role: { in: ["TEACHER", "ADMIN"] },
      teaching: { some: {} },
    },
    include: { preferences: true, school: true },
  });

  for (const teacher of teachers) {
    const prefs = teacher.preferences;
    const frequency = prefs?.pendingDigest ?? "DAILY";
    if (frequency === "OFF" && !options.force) continue;

    const timezone = teacher.school.timezone;
    const now = new Date();

    if (!options.force) {
      if (localHour(timezone, now) !== (prefs?.digestHour ?? 16)) continue;
      // Weekly digests go out on Monday, when the week can still be fixed.
      if (frequency === "WEEKLY" && now.getUTCDay() !== 1) continue;
    }

    result.teachersChecked += 1;

    const minDays = prefs?.pendingAfterDays ?? 3;
    const [items, waiting] = await Promise.all([
      findPendingFor(teacher.id, teacher.role, teacher.schoolId, { minDays }),
      findPendingAssignmentsFor(teacher.id, teacher.role, teacher.schoolId, { minDays }),
    ]);
    if (items.length === 0 && waiting.length === 0) continue;

    const dedupeKey = `pending:${dayStamp(timezone, now)}`;
    const existing = await prisma.notification.findUnique({
      where: { userId_dedupeKey: { userId: teacher.id, dedupeKey } },
    });
    if (existing && !options.force) continue;

    /* One list for the email, in the order a teacher would work through it: the
       piles handed in and not marked first, because those are entirely the
       teacher's to clear, then the individual marks left pending. */
    const lines = [
      ...waiting.map((a) => ({
        title: `${a.assignmentName} — handed in, not marked`,
        detail: `${a.className ?? a.gradebookName} · ${a.marked} of ${a.roster} marked · waiting ${a.daysPending} ${a.daysPending === 1 ? "day" : "days"}`,
        days: a.daysPending,
      })),
      ...items.map((i) => ({
        title: `${i.studentName} — ${i.assignmentName}`,
        detail: `${i.className ?? i.gradebookName} · pending ${i.daysPending} ${i.daysPending === 1 ? "day" : "days"}`,
        days: i.daysPending,
      })),
    ];

    const classes = new Set([
      ...items.map((i) => i.className ?? i.gradebookName),
      ...waiting.map((a) => a.className ?? a.gradebookName),
    ]);
    const oldestDays = Math.max(...lines.map((l) => l.days), 0);
    const counts = [
      waiting.length > 0
        ? `${waiting.length} ${waiting.length === 1 ? "assignment" : "assignments"} to mark`
        : null,
      items.length > 0
        ? `${items.length} pending ${items.length === 1 ? "mark" : "marks"}`
        : null,
    ].filter(Boolean);

    const title = `${counts.join(" and ")} waiting`;
    const body =
      `Across ${classes.size} ${classes.size === 1 ? "class" : "classes"}. ` +
      `The oldest has been waiting ${oldestDays} ${oldestDays === 1 ? "day" : "days"}.`;

    const notification = await prisma.notification.upsert({
      where: { userId_dedupeKey: { userId: teacher.id, dedupeKey } },
      create: {
        userId: teacher.id,
        type: "PENDING_SCORES",
        title,
        body,
        link: "/pending",
        payload: { count: lines.length, assignments: waiting.length, oldestDays },
        dedupeKey,
      },
      update: {
        title,
        body,
        payload: { count: lines.length, assignments: waiting.length, oldestDays },
      },
    });
    if (!existing) result.notificationsCreated += 1;

    if (prefs?.emailEnabled !== false) {
      const { sent } = await sendMail(
        {
          to: await recipientsFor(teacher.id, teacher.email),
          subject: title,
          text: [
            body,
            "",
            ...lines.slice(0, 25).map((l) => `- ${l.title} (${l.detail})`),
            lines.length > 25 ? `...and ${lines.length - 25} more` : "",
            "",
            `${env.APP_URL}/pending`,
          ]
            .filter(Boolean)
            .join("\n"),
          html: digestHtml({
            heading: title,
            intro: body,
            items: lines.slice(0, 25).map((l) => ({ title: l.title, detail: l.detail })),
            linkText: "Open the pending queue",
            linkUrl: `${env.APP_URL}/pending`,
          }),
        },
        log,
      );

      if (sent) {
        result.emailsSent += 1;
        await prisma.notification.update({
          where: { id: notification.id },
          data: { emailedAt: new Date() },
        });
      }
    }
  }

  log.info(result, "pending sweep finished");
  return result;
}
