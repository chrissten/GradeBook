import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./prisma.js";
import { formatDay, parseDay, todayIn } from "./attendance.js";
import { addDays, weekStart } from "./calendar.js";
import { changedDates, describe, settle, verb } from "./planNotice.js";
import { publishedWeekStarts } from "./planPublication.js";
import { emailAndRecord } from "./alerts.js";
import { recipientsFor } from "./addresses.js";

/* Telling families when a lesson plan is published or changed.

   A teacher fixing a week saves a dozen times, and a family that got an email for each would
   stop reading them. So nothing is sent from the save itself: a save only *records* which
   published days it changed (`PlanChange`), and a sweep sends one notice per family, per class,
   once the class has been quiet for a few minutes. Only what a family can already read counts:
   a draft week is nobody's business, a week that was published and then withdrawn is dropped
   before it is announced, and a save that changed nothing records nothing. */

/// How long a class has to go without an edit before its families are told.
export const QUIET_MINUTES = 10;

// --- Noticing a change ----------------------------------------------------------------------

/// A fingerprint of what each planned day says, by date: its lines, their problems and notes, the
/// work they name, and any "no class" reason. Two saves with the same fingerprint changed nothing
/// a family could read.
export async function fingerprints(sectionId: string): Promise<Map<string, string>> {
  const days = await prisma.planDay.findMany({
    where: { sectionId },
    include: { items: { orderBy: { position: "asc" }, include: { work: { select: { title: true } } } } },
  });
  return new Map(
    days.map((day) => {
      const content = JSON.stringify([
        day.noClass,
        day.items.map((i) => [i.kind, i.text, i.scope, i.notes, i.work?.title ?? null]),
      ]);
      return [formatDay(day.date), createHash("sha1").update(content).digest("hex")];
    }),
  );
}

/// Runs `change` (a save to a class's plan) and records which published, not-yet-past days it
/// altered. Recording can fail without failing the save: it is logged.
export async function trackPlanChanges<T>(
  log: FastifyBaseLogger,
  sectionId: string,
  change: () => Promise<T>,
): Promise<T> {
  let before: Map<string, string> | null = null;
  try {
    before = await fingerprints(sectionId);
  } catch (error) {
    log.error({ err: error, sectionId }, "could not read the plan before a change");
  }
  const result = await change();
  if (before) {
    try {
      await recordChanges(sectionId, changedDates(before, await fingerprints(sectionId)));
    } catch (error) {
      log.error({ err: error, sectionId }, "could not record a plan change");
    }
  }
  return result;
}

async function schoolToday(sectionId: string): Promise<string> {
  const section = await prisma.courseSection.findUnique({
    where: { id: sectionId },
    select: { school: { select: { timezone: true } } },
  });
  return todayIn(section?.school.timezone ?? "America/New_York");
}

/// Notes that these days of the plan changed: those in a published week, and not already over.
export async function recordChanges(sectionId: string, dates: string[]): Promise<number> {
  if (dates.length === 0) return 0;
  const today = await schoolToday(sectionId);
  const upcoming = dates.filter((d) => d >= today);
  if (upcoming.length === 0) return 0;
  const published = await publishedWeekStarts(sectionId, upcoming[0]!, upcoming[upcoming.length - 1]!);
  const live = upcoming.filter((d) => published.has(weekStart(d)));
  if (live.length === 0) return 0;
  const { count } = await prisma.planChange.createMany({
    data: live.map((d) => ({ sectionId, kind: "CHANGED" as const, date: parseDay(d) })),
  });
  return count;
}

/// Notes that these weeks (by their Sunday) were just published, those not already over.
export async function recordPublished(sectionId: string, weeks: string[]): Promise<number> {
  if (weeks.length === 0) return 0;
  const today = await schoolToday(sectionId);
  const current = weeks.filter((w) => addDays(w, 6) >= today);
  if (current.length === 0) return 0;
  const { count } = await prisma.planChange.createMany({
    data: current.map((w) => ({ sectionId, kind: "PUBLISHED" as const, date: parseDay(w) })),
  });
  return count;
}

// --- The sweep ---------------------------------------------------------------------------------

export interface PlanNoticeResult {
  classes: number;
  notificationsCreated: number;
  emailsSent: number;
}

/// Tells each family and student about the plan changes that have gone quiet. A class is ready
/// once its newest recorded change is `quietMinutes` old (0 sends at once). Teachers and
/// administrators are never told: they made the change, and they read the live plan anyway.
export async function runPlanChangeNotices(
  log: FastifyBaseLogger,
  options: { quietMinutes?: number; sectionId?: string; now?: Date } = {},
): Promise<PlanNoticeResult> {
  const result: PlanNoticeResult = { classes: 0, notificationsCreated: 0, emailsSent: 0 };
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - (options.quietMinutes ?? QUIET_MINUTES) * 60_000);

  const rows = await prisma.planChange.findMany({
    where: { notifiedAt: null, sectionId: options.sectionId },
    orderBy: { changedAt: "asc" },
  });
  const bySection = new Map<string, typeof rows>();
  for (const row of rows) bySection.set(row.sectionId, [...(bySection.get(row.sectionId) ?? []), row]);

  // One email per person however many of their classes changed.
  const perUser = new Map<
    string,
    { to: string[]; emailOk: boolean; notificationIds: string[]; items: { title: string; detail: string }[]; firstDate: string }
  >();

  for (const [sectionId, changes] of bySection) {
    const newest = changes[changes.length - 1]!.changedAt;
    if (newest > cutoff) continue; // still being edited

    const dates = changes.map((c) => formatDay(c.date)).sort();
    const published = await publishedWeekStarts(sectionId, dates[0]!, dates[dates.length - 1]!);
    const settled = settle(changes.map((c) => ({ kind: c.kind, date: formatDay(c.date) })), published);
    const ids = changes.map((c) => c.id);
    const done = () => prisma.planChange.updateMany({ where: { id: { in: ids } }, data: { notifiedAt: now } });

    if (settled.weeks.length === 0 && settled.days.length === 0) {
      await done();
      continue;
    }

    const section = await prisma.courseSection.findUnique({
      where: { id: sectionId },
      select: {
        name: true,
        isActive: true,
        teachers: { select: { teacherId: true } },
        enrollments: {
          where: { droppedOn: null, student: { isActive: true } },
          select: {
            student: {
              select: {
                login: { include: { preferences: true } },
                guardians: {
                  where: { canViewGrades: true },
                  include: { guardian: { include: { preferences: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!section || !section.isActive) {
      await done();
      continue;
    }

    // Everyone who reads this class as a family: each enrolled student's own login, and the
    // guardians who may see their grades. Staff are left out, and so is anyone who has switched
    // these off.
    const teaching = new Set(section.teachers.map((t) => t.teacherId));
    const people = new Map<string, NonNullable<(typeof section.enrollments)[number]["student"]["login"]>>();
    for (const { student } of section.enrollments) {
      for (const user of [student.login, ...student.guardians.map((g) => g.guardian)]) {
        if (user && user.isActive && user.role !== "ADMIN" && !teaching.has(user.id)) people.set(user.id, user);
      }
    }

    result.classes += 1;
    const stamp = newest.getTime();
    const what = describe(settled);
    const title = `${section.name}: lesson plan ${verb(settled)}`;
    // Where the notice lands: the first day it is about.
    const earliest = [settled.days[0], settled.weeks[0] ? addDays(settled.weeks[0], 1) : undefined]
      .filter((d): d is string => !!d)
      .sort()[0]!;

    for (const user of people.values()) {
      if (user.preferences?.planAlerts === false) continue;
      const dedupeKey = `plan:${sectionId}:${stamp}`;
      const exists = await prisma.notification.findUnique({ where: { userId_dedupeKey: { userId: user.id, dedupeKey } } });
      if (exists) continue;
      const created = await prisma.notification.create({
        data: {
          userId: user.id,
          type: "PLAN_CHANGED",
          title,
          body: what,
          link: `/family/plan?date=${earliest}`,
          payload: { sectionId, weeks: settled.weeks, days: settled.days },
          dedupeKey,
        },
      });
      result.notificationsCreated += 1;

      const entry = perUser.get(user.id) ?? {
        to: await recipientsFor(user.id, user.email),
        emailOk: user.preferences?.emailEnabled !== false,
        notificationIds: [],
        items: [],
        firstDate: earliest,
      };
      entry.notificationIds.push(created.id);
      entry.items.push({ title: section.name, detail: `Lesson plan ${verb(settled)}. ${what}` });
      if (earliest < entry.firstDate) entry.firstDate = earliest;
      perUser.set(user.id, entry);
    }
    await done();
  }

  for (const entry of perUser.values()) {
    if (!entry.emailOk) continue;
    const many = entry.items.length > 1;
    const sent = await emailAndRecord(log, {
      notificationIds: entry.notificationIds,
      to: entry.to,
      title: many ? `Lesson plans changed in ${entry.items.length} classes` : `${entry.items[0]!.title}: lesson plan changed`,
      intro: "A teacher has published or changed a lesson plan.",
      items: entry.items,
      linkText: "See the lesson plan",
      path: `/family/plan?date=${entry.firstDate}`,
    });
    if (sent) result.emailsSent += 1;
  }

  if (result.classes > 0) log.info(result, "plan change notices finished");
  return result;
}
