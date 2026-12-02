import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { addDays, weekStart } from "./calendar.js";
import { badRequest } from "./errors.js";
import type { PlanDayView } from "./planDb.js";
import { teacherName } from "./teacherName.js";

/* Which weeks of a class's plan families may see.

   A week is a draft until a teacher (or an administrator) publishes it. A draft is read by the
   class's teachers and by administrators, who can look over a proposed plan before it goes out,
   and by nobody else; a published week is read by anyone with access to the class, as before.
   Publishing is per week, because a week is what is handed out, and it says nothing about what
   is in the week: edits to a published week are live. The pure parts are here so they can be
   tested; the rest reads and writes `PlanWeek`. */

/// A year of weeks, and a little over: the most one publish call may reach across.
export const MAX_PUBLICATION_WEEKS = 60;

/// The Sundays that start every week touching `from` to `to`, in order.
export function weekStartsIn(from: string, to: string): string[] {
  const weeks: string[] = [];
  for (let start = weekStart(from); start <= to; start = addDays(start, 7)) {
    weeks.push(start);
    if (weeks.length > MAX_PUBLICATION_WEEKS) throw badRequest(`Publish at most ${MAX_PUBLICATION_WEEKS} weeks at a time`);
  }
  return weeks;
}

export type PublishedDay = PlanDayView & { published: boolean };

/// Each day marked with whether its week is published.
export function withPublication(days: PlanDayView[], published: Set<string>): PublishedDay[] {
  return days.map((day) => ({ ...day, published: published.has(weekStart(day.date)) }));
}

/// What a family sees: a draft week keeps its calendar (so the screen can say "not published
/// yet") but none of its lines and no reason for a missing class.
export function forFamilies(days: PublishedDay[]): PublishedDay[] {
  return days.map((day) => (day.published ? day : { ...day, items: [], noClass: null }));
}

/// The weeks (by their Sunday) of a class's plan that are published, among those touching the range.
export async function publishedWeekStarts(sectionId: string, from: string, to: string): Promise<Set<string>> {
  const rows = await prisma.planWeek.findMany({
    where: { sectionId, weekStart: { gte: parseDay(weekStart(from)), lte: parseDay(weekStart(to)) } },
    select: { weekStart: true },
  });
  return new Set(rows.map((r) => formatDay(r.weekStart)));
}

/// Publishes or withdraws every week touching `from` to `to`. Only a week with something planned
/// can be published (an empty week has nothing to show); withdrawing works on any. Returns how
/// many weeks changed.
export async function setPublication(
  sectionId: string,
  from: string,
  to: string,
  published: boolean,
  userId: string,
): Promise<number> {
  const weeks = weekStartsIn(from, to);
  if (!published) {
    const { count } = await prisma.planWeek.deleteMany({
      where: { sectionId, weekStart: { in: weeks.map(parseDay) } },
    });
    return count;
  }
  const planned = await prisma.planDay.findMany({
    where: { sectionId, date: { gte: parseDay(weeks[0]!), lte: parseDay(addDays(weeks[weeks.length - 1]!, 6)) } },
    select: { date: true },
  });
  const plannedWeeks = new Set(planned.map((d) => weekStart(formatDay(d.date))));
  const { count } = await prisma.planWeek.createMany({
    data: weeks.filter((w) => plannedWeeks.has(w)).map((w) => ({ sectionId, weekStart: parseDay(w), publishedById: userId })),
    skipDuplicates: true,
  });
  return count;
}

export interface AwaitingClass {
  classId: string;
  className: string;
  teachers: string[];
  /// Weeks with something planned that families cannot see yet.
  draftWeeks: number;
  /// The Sundays of the first and last of them.
  firstWeek: string;
  lastWeek: string;
  publishedWeeks: number;
}

/// The classes with plan weeks still to publish, from the week of `today` on (a week already
/// over is history, not something proposed). `sectionIds` null means every class in the school.
export async function awaitingPublication(
  schoolId: string,
  sectionIds: string[] | null,
  today: string,
): Promise<AwaitingClass[]> {
  const sections = await prisma.courseSection.findMany({
    where: { schoolId, ...(sectionIds ? { id: { in: sectionIds } } : {}) },
    select: {
      id: true,
      name: true,
      teachers: { select: { teacher: { select: { firstName: true, lastName: true, honorific: true } } } },
      planDays: { where: { date: { gte: parseDay(weekStart(today)) } }, select: { date: true } },
      planWeeks: { select: { weekStart: true } },
    },
    orderBy: { name: "asc" },
  });

  const result: AwaitingClass[] = [];
  for (const section of sections) {
    const published = new Set(section.planWeeks.map((w) => formatDay(w.weekStart)));
    const planned = [...new Set(section.planDays.map((d) => weekStart(formatDay(d.date))))].sort();
    const drafts = planned.filter((w) => !published.has(w));
    if (drafts.length === 0) continue;
    result.push({
      classId: section.id,
      className: section.name,
      teachers: section.teachers.map((t) => teacherName(t.teacher)),
      draftWeeks: drafts.length,
      firstWeek: drafts[0]!,
      lastWeek: drafts[drafts.length - 1]!,
      publishedWeeks: planned.length - drafts.length,
    });
  }
  return result;
}
