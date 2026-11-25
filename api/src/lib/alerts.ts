import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./prisma.js";
import { FAMILY_VISIBLE_ASSIGNMENT } from "./visibility.js";
import { env } from "../env.js";
import { digestHtml, sendMail } from "./mailer.js";
import { recipientsFor } from "./addresses.js";
import { dayStamp, localHour, localWeekday } from "./clock.js";
import { SPECIAL_CODES, findSpecialMarks } from "./reportData.js";
import { loadGrid } from "./grid.js";

/* The messages the school asked for, beyond the pending digest:

     - a parent is told when their child's work is marked MWP, MWA, MUR, INC or REDO
     - a parent gets a weekly progress report for the classes that send one
     - a teacher gets a list of everything outstanding on Monday and Wednesday at
       noon, so Tuesday and Thursday can be spent collecting it

   Each one writes an in-app notification (the record) and, unless the person has
   switched email off, an email. Every notification is keyed so a retry or a
   redeploy cannot send the same thing twice. */

/// Monday and Wednesday at noon, school time (0 = Sunday). The head of school's
/// "maybe": change here if the days or hour move.
export const FOLLOW_UP_SLOTS = [
  { weekday: 1, hour: 12 },
  { weekday: 3, hour: 12 },
];
/// Friday afternoon, school time: the weekly report lands before the weekend.
export const WEEKLY_REPORT_SLOT = { weekday: 5, hour: 16 };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function emailAndRecord(
  log: FastifyBaseLogger,
  options: {
    notificationIds: string[];
    to: string[];
    title: string;
    intro: string;
    items: { title: string; detail: string }[];
    linkText: string;
    path: string;
  },
) {
  const url = `${env.APP_URL}${options.path}`;
  const shown = options.items.slice(0, 30);
  const { sent } = await sendMail(
    {
      to: options.to,
      subject: options.title,
      text: [
        options.intro,
        "",
        ...shown.map((i) => `- ${i.title} (${i.detail})`),
        options.items.length > shown.length ? `...and ${options.items.length - shown.length} more` : "",
        "",
        url,
      ]
        .filter((line, i) => line !== "" || i > 0)
        .join("\n"),
      html: digestHtml({
        heading: options.title,
        intro: options.intro,
        items: shown,
        linkText: options.linkText,
        linkUrl: url,
      }),
    },
    log,
  );
  if (sent) {
    await prisma.notification.updateMany({
      where: { id: { in: options.notificationIds } },
      data: { emailedAt: new Date() },
    });
  }
  return sent;
}

// --- A parent hears about a mark ---------------------------------------------

/// Tells each guardian (who can view grades, and has not opted out) that one of
/// their child's marks is now MWP, MWA, MUR, INC or REDO. Called after a mark is
/// saved; it quietly does nothing for any other mark, for a gradebook the
/// teacher has not published, or when the mark was already that code.
export async function sendMarkAlerts(log: FastifyBaseLogger, scoreIds: string[]) {
  if (scoreIds.length === 0) return { notified: 0, emailed: 0 };

  const scores = await prisma.score.findMany({
    where: {
      id: { in: scoreIds },
      code: { code: { in: [...SPECIAL_CODES] } },
      assignment: { ...FAMILY_VISIBLE_ASSIGNMENT, gradebook: { publishGrades: true, isTemplate: false } },
    },
    include: {
      code: true,
      student: { include: { guardians: { where: { canViewGrades: true }, include: { guardian: { include: { preferences: true } } } } } },
      assignment: { include: { gradebook: { include: { section: true } } } },
    },
  });

  // One email per guardian, covering every new alert in this save.
  const perGuardian = new Map<
    string,
    {
      to: string[];
      notifications: { id: string }[];
      items: { title: string; detail: string }[];
      emailOk: boolean;
    }
  >();
  let notified = 0;

  for (const score of scores) {
    for (const link of score.student.guardians) {
      const guardian = link.guardian;
      if (!guardian.isActive || guardian.preferences?.markAlerts === false) continue;

      const code = score.code!;
      const dedupeKey = `mark:${score.id}:${code.code}`;
      const exists = await prisma.notification.findUnique({
        where: { userId_dedupeKey: { userId: guardian.id, dedupeKey } },
      });
      if (exists) continue;

      const name = score.student.preferredName ?? score.student.firstName;
      const className = score.assignment.gradebook.section?.name ?? score.assignment.gradebook.name;
      const title = `${name}: ${code.code} on ${score.assignment.name}`;
      const body = `${code.label} in ${className}${score.comment ? `. ${score.comment}` : "."}`;

      const created = await prisma.notification.create({
        data: {
          userId: guardian.id,
          type: "MARK_ALERT",
          title,
          body,
          link: `/students/${score.studentId}/gradebooks/${score.assignment.gradebookId}`,
          payload: { scoreId: score.id, code: code.code },
          dedupeKey,
        },
      });
      notified += 1;

      const entry = perGuardian.get(guardian.id) ?? {
        to: await recipientsFor(guardian.id, guardian.email),
        notifications: [],
        items: [],
        emailOk: guardian.preferences?.emailEnabled !== false,
      };
      entry.notifications.push({ id: created.id });
      entry.items.push({ title, detail: body });
      perGuardian.set(guardian.id, entry);
    }
  }

  let emailed = 0;
  for (const entry of perGuardian.values()) {
    if (!entry.emailOk) continue;
    const many = entry.items.length > 1;
    const sent = await emailAndRecord(log, {
      notificationIds: entry.notifications.map((n) => n.id),
      to: entry.to,
      title: many ? `${entry.items.length} marks need attention` : entry.items[0].title,
      intro: "A teacher has marked work that still needs to be handed in or put right.",
      items: entry.items,
      linkText: "See the gradebook",
      path: "/",
    });
    if (sent) emailed += 1;
  }

  return { notified, emailed };
}

// --- A teacher's Monday and Wednesday list ----------------------------------

export interface DigestResult {
  recipients: number;
  notificationsCreated: number;
  emailsSent: number;
}

/// Everything outstanding in a teacher's own classes (MWP, MWA, MUR, INC, REDO),
/// at noon on Monday and Wednesday, so follow-up can happen on Tuesday and
/// Thursday. `force` ignores the clock; `userId` limits it to one teacher.
export async function runFollowUpDigest(
  log: FastifyBaseLogger,
  options: { force?: boolean; userId?: string } = {},
): Promise<DigestResult> {
  const result: DigestResult = { recipients: 0, notificationsCreated: 0, emailsSent: 0 };

  const teachers = await prisma.user.findMany({
    where: { id: options.userId, isActive: true, role: { in: ["TEACHER", "ADMIN"] }, teaching: { some: {} } },
    include: { preferences: true, school: true },
  });

  for (const teacher of teachers) {
    if (teacher.preferences?.followUpDigest === false && !options.force) continue;

    const timezone = teacher.school.timezone;
    const now = new Date();
    if (!options.force) {
      const slot = FOLLOW_UP_SLOTS.find(
        (s) => s.weekday === localWeekday(timezone, now) && s.hour === localHour(timezone, now),
      );
      if (!slot) continue;
    }

    // An administrator who also teaches gets their own classes, not the school's.
    const rows = await findSpecialMarks(
      { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", studentId: null },
      { codes: [...SPECIAL_CODES] },
    );
    if (rows.length === 0) continue;
    result.recipients += 1;

    const dedupeKey = `special:${dayStamp(timezone, now)}:${localHour(timezone, now)}`;
    const existing = await prisma.notification.findUnique({
      where: { userId_dedupeKey: { userId: teacher.id, dedupeKey } },
    });
    if (existing && !options.force) continue;

    const byCode = SPECIAL_CODES.map((c) => ({ code: c, n: rows.filter((r) => r.code === c).length })).filter(
      (c) => c.n > 0,
    );
    const students = new Set(rows.map((r) => r.studentId)).size;
    const title = `${plural(rows.length, "outstanding mark")} to follow up`;
    const body = `${byCode.map((c) => `${c.n} ${c.code}`).join(", ")} across ${plural(students, "student")}.`;

    const notification = await prisma.notification.upsert({
      where: { userId_dedupeKey: { userId: teacher.id, dedupeKey } },
      create: {
        userId: teacher.id,
        type: "SPECIAL_MARKS_DIGEST",
        title,
        body,
        link: "/reports",
        payload: { count: rows.length, byCode },
        dedupeKey,
      },
      update: { title, body, payload: { count: rows.length, byCode } },
    });
    if (!existing) result.notificationsCreated += 1;

    if (teacher.preferences?.emailEnabled !== false) {
      const sent = await emailAndRecord(log, {
        notificationIds: [notification.id],
        to: await recipientsFor(teacher.id, teacher.email),
        title,
        intro: body,
        items: rows.map((r) => ({
          title: `${r.studentName} — ${r.assignmentName} (${r.code})`,
          detail: `${r.className} · ${plural(r.daysOutstanding, "day")} outstanding`,
        })),
        linkText: "Open the special marks report",
        path: "/reports",
      });
      if (sent) result.emailsSent += 1;
    }
  }

  log.info(result, "follow-up digest finished");
  return result;
}

// --- A parent's weekly progress report --------------------------------------

/// A summary per child for the classes that send one: the current average,
/// anything outstanding, and work not yet graded. Published gradebooks only, as
/// everything a family sees. `force` ignores the clock; `guardianId` limits it to
/// one parent.
export async function runWeeklyReports(
  log: FastifyBaseLogger,
  options: { force?: boolean; guardianId?: string } = {},
): Promise<DigestResult> {
  const result: DigestResult = { recipients: 0, notificationsCreated: 0, emailsSent: 0 };

  const guardians = await prisma.user.findMany({
    where: {
      id: options.guardianId,
      isActive: true,
      guardianOf: { some: { canViewGrades: true } },
    },
    include: {
      preferences: true,
      school: true,
      guardianOf: {
        where: { canViewGrades: true },
        include: {
          student: {
            include: {
              enrollments: {
                where: { droppedOn: null, section: { weeklyProgressReport: true, isActive: true } },
                include: {
                  section: {
                    include: {
                      gradebooks: {
                        where: {
                          isTemplate: false,
                          publishGrades: true,
                          OR: [{ term: { isCurrent: true } }, { termId: null }],
                        },
                        include: { term: true },
                      },
                      teachers: { include: { teacher: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  for (const guardian of guardians) {
    if (guardian.preferences?.weeklyReport === false && !options.force) continue;

    const timezone = guardian.school.timezone;
    const now = new Date();
    if (
      !options.force &&
      !(localWeekday(timezone, now) === WEEKLY_REPORT_SLOT.weekday && localHour(timezone, now) === WEEKLY_REPORT_SLOT.hour)
    ) {
      continue;
    }

    const items: { title: string; detail: string }[] = [];
    const children = new Set<string>();

    for (const link of guardian.guardianOf) {
      const student = link.student;
      if (!student.isActive) continue;
      const name = student.preferredName ?? student.firstName;

      for (const enrollment of student.enrollments) {
        for (const gradebook of enrollment.section.gradebooks) {
          const grid = await loadGrid({
            gradebookId: gradebook.id,
            onlyStudentIds: [student.id],
            publishedOnly: true,
          });
          const grade = grid.rows[0]?.grade;
          if (!grade) continue;
          children.add(student.id);

          const average =
            grade.percent === null ? "no grade yet" : `${Math.round(grade.percent * 10) / 10}%${grade.letter ? ` (${grade.letter})` : ""}`;
          const notes = [
            grade.missing > 0 ? `${grade.missing} missing or to redo` : "",
            grade.pending > 0 ? `${grade.pending} waiting to be graded` : "",
            grade.ungraded > 0 ? `${grade.ungraded} not graded yet` : "",
          ].filter(Boolean);
          items.push({
            title: `${name} — ${enrollment.section.name}: ${average}`,
            detail: notes.length ? notes.join(" · ") : "Nothing outstanding",
          });
        }
      }
    }
    if (items.length === 0) continue;
    result.recipients += 1;

    const dedupeKey = `weekly:${dayStamp(timezone, now)}`;
    const existing = await prisma.notification.findUnique({
      where: { userId_dedupeKey: { userId: guardian.id, dedupeKey } },
    });
    if (existing && !options.force) continue;

    const title = `Weekly progress: ${plural(children.size, "student")}, ${plural(items.length, "class", "classes")}`;
    const body = "Where each class stands this week.";
    const notification = await prisma.notification.upsert({
      where: { userId_dedupeKey: { userId: guardian.id, dedupeKey } },
      create: { userId: guardian.id, type: "WEEKLY_PROGRESS", title, body, link: "/", dedupeKey },
      update: { title, body },
    });
    if (!existing) result.notificationsCreated += 1;

    if (guardian.preferences?.emailEnabled !== false) {
      const sent = await emailAndRecord(log, {
        notificationIds: [notification.id],
        to: await recipientsFor(guardian.id, guardian.email),
        title,
        intro: body,
        items,
        linkText: "Open the gradebook",
        path: "/",
      });
      if (sent) result.emailsSent += 1;
    }
  }

  log.info(result, "weekly reports finished");
  return result;
}
