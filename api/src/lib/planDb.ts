import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { badRequest } from "./errors.js";
import { calendarDays } from "./calendarDb.js";
import { isLessonDay, type DayInfo } from "./calendar.js";
import {
  cleanItems,
  itemSize,
  problemListWarnings,
  unionProblems,
  formatProblems,
  type ItemInput,
  type PlanItemKind,
} from "./plans.js";

export interface PlanItemView {
  id: string;
  kind: PlanItemKind;
  text: string;
  scope: string | null;
  notes: string[];
  work: { id: string; title: string } | null;
  /// The problems as shown: typed, or the sum of what the work set was assigned.
  shown: string | null;
  /// How many problems, when they are numbers.
  count: number | null;
  /// A number written twice or out of order, in a list that still counts.
  warnings: string[];
}

export interface PlanDayView extends DayInfo {
  /// Why the class does not meet on a lesson day, when it does not.
  noClass: string | null;
  items: PlanItemView[];
}

/// A class's plan from `from` to `to` (inclusive), one entry for every date: what the school
/// calendar says it is, and the lines planned for it, if any. A closure shows as a closure.
export async function loadPlan(
  schoolId: string,
  sectionId: string,
  from: string,
  to: string,
): Promise<PlanDayView[]> {
  const [calendar, planned] = await Promise.all([
    calendarDays(schoolId, from, to),
    prisma.planDay.findMany({
      where: { sectionId, date: { gte: parseDay(from), lte: parseDay(to) } },
      include: { items: { orderBy: { position: "asc" }, include: { work: true } } },
    }),
  ]);

  // Everything each work set was assigned, anywhere in the plan: a check on Tuesday is the
  // sum of what was set on Friday and Monday, whichever of those days are on screen.
  const workIds = [...new Set(planned.flatMap((d) => d.items.map((i) => i.workId)).filter((id): id is string => !!id))];
  const assigned = await prisma.planItem.findMany({
    where: { workId: { in: workIds }, kind: "WORK" },
    select: { workId: true, scope: true },
  });
  const scopesByWork = new Map<string, (string | null)[]>();
  for (const a of assigned) scopesByWork.set(a.workId!, [...(scopesByWork.get(a.workId!) ?? []), a.scope]);

  const byDate = new Map(planned.map((d) => [formatDay(d.date), d]));
  return calendar.map((info) => {
    const day = byDate.get(info.date);
    return {
      ...info,
      noClass: day?.noClass ?? null,
      items: (day?.items ?? []).map((item) => {
        const size = itemSize(item, item.workId ? (scopesByWork.get(item.workId) ?? []) : []);
        return {
          id: item.id,
          kind: item.kind,
          text: item.text,
          scope: item.scope,
          notes: item.notes,
          work: item.work ? { id: item.work.id, title: item.work.title } : null,
          shown: size.shown,
          count: size.count,
          warnings: item.scope ? problemListWarnings(item.scope) : [],
        };
      }),
    };
  });
}

export interface DayInput {
  noClass?: string | null;
  items: ItemInput[];
}

/// Why `date` cannot have a plan, or null if it can: only a lesson day on the school
/// calendar takes one.
export function whyNoPlan(info: DayInfo): string | null {
  if (isLessonDay(info.type)) return null;
  if (info.type === "CLOSED" || info.type === "SPECIAL_EVENT") {
    return `There are no lessons on ${info.date} (${info.name ?? "no classes"})`;
  }
  return `${info.date} is not a school day on the calendar`;
}

/// Replaces a class's plan for one day, all at once. Work sets are found by title in the
/// class (or made), the day's old lines are swapped for the new ones, and a work set nothing
/// refers to any longer is dropped. A day left with no lines and no "no class" reason is
/// deleted, so it can be cleared even after the calendar has changed under it.
export async function savePlanDay(
  db: Prisma.TransactionClient,
  schoolId: string,
  sectionId: string,
  day: string,
  input: DayInput,
): Promise<void> {
  const date = parseDay(day);
  const items = cleanItems(input.items);
  const noClass = input.noClass?.trim() || null;
  if (noClass && noClass.length > 200) throw badRequest("The reason is too long");

  if (items.length === 0 && !noClass) {
    await db.planDay.deleteMany({ where: { sectionId, date } });
  } else {
    // Only a lesson day on the school calendar takes a plan.
    const [info] = await calendarDays(schoolId, day, day);
    const reason = info ? whyNoPlan(info) : null;
    if (reason) throw badRequest(reason);

    const titles = [...new Set(items.map((i) => i.work).filter((t): t is string => !!t))];
    const works = new Map<string, string>();
    for (const title of titles) {
      const work = await db.planWork.upsert({
        where: { sectionId_title: { sectionId, title } },
        create: { sectionId, title },
        update: {},
      });
      works.set(title, work.id);
    }

    const planDay = await db.planDay.upsert({
      where: { sectionId_date: { sectionId, date } },
      create: { sectionId, date, noClass },
      update: { noClass },
    });
    await db.planItem.deleteMany({ where: { dayId: planDay.id } });
    if (items.length > 0) {
      await db.planItem.createMany({
        data: items.map((item, position) => ({
          dayId: planDay.id,
          position,
          kind: item.kind,
          text: item.text,
          scope: item.scope,
          notes: item.notes,
          workId: item.work ? works.get(item.work)! : null,
        })),
      });
    }
  }

  // A work set that no line mentions any more is just clutter in the picker.
  await db.planWork.deleteMany({ where: { sectionId, items: { none: {} } } });
}

export interface WorkView {
  id: string;
  title: string;
  /// How many problems were assigned in all, when they are numbers.
  count: number | null;
  /// The problems as shown, or null.
  shown: string | null;
  /// The first day it was assigned, if it was.
  assignedOn: string | null;
  /// The day it is due, if a line says so: its "Due" line, or else the day it is checked.
  dueOn: string | null;
  uses: number;
}

export interface WorkLineView {
  id: string;
  date: string;
  kind: PlanItemKind;
  /// What was typed: which problems for an assignment, an override for a check or due date.
  scope: string | null;
  /// The problems as shown and how many, as on the day itself.
  shown: string | null;
  count: number | null;
  warnings: string[];
}

/// Every line that mentions one work set, in date order: where it is assigned, checked and
/// due. Null if the class has no such work.
export async function workLines(sectionId: string, workId: string): Promise<WorkLineView[] | null> {
  const work = await prisma.planWork.findFirst({
    where: { id: workId, sectionId },
    include: { items: { include: { day: { select: { date: true } } } } },
  });
  if (!work) return null;
  const assigned = work.items.filter((i) => i.kind === "WORK").map((i) => i.scope);
  return work.items
    .map((item) => {
      const size = itemSize(item, assigned);
      return {
        id: item.id,
        date: formatDay(item.day.date),
        position: item.position,
        kind: item.kind,
        scope: item.scope,
        shown: size.shown,
        count: size.count,
        warnings: item.scope ? problemListWarnings(item.scope) : [],
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.position - b.position)
    .map(({ position: _position, ...line }) => line);
}

/// The work sets of a class, with what each adds up to and where it appears.
export async function listWork(sectionId: string): Promise<WorkView[]> {
  const works = await prisma.planWork.findMany({
    where: { sectionId },
    include: { items: { include: { day: { select: { date: true } } } } },
    orderBy: { title: "asc" },
  });
  return works.map((work) => {
    const dates = (kind: PlanItemKind) =>
      work.items
        .filter((i) => i.kind === kind)
        .map((i) => formatDay(i.day.date))
        .sort();
    const numbers = unionProblems(work.items.filter((i) => i.kind === "WORK").map((i) => i.scope));
    return {
      id: work.id,
      title: work.title,
      count: numbers.length || null,
      shown: numbers.length ? formatProblems(numbers) : null,
      assignedOn: dates("WORK")[0] ?? null,
      // Geometry and Algebra never write "Due"; they check the work in class ("Independent
      // work check"), and that day is when it is due.
      dueOn: dates("DUE")[0] ?? dates("CHECK")[0] ?? null,
      uses: work.items.length,
    };
  });
}
