import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { isLessonDay, weekStart } from "./calendar.js";
import { loadPlan } from "./planDb.js";
import { publishedWeekStarts, type PublishedDay, withPublication } from "./planPublication.js";
import type { PlanItemKind } from "./plans.js";

/* A child's to-do list: what is asked of them, across every class, in the order the days come.

   It is drawn from the lesson plan, so it can only say what the plan says, and only what a family
   may read of it. Each piece of homework appears once, on the day it is checked or handed in
   ("Independent work check: Lesson 2.6, 22 exercises", with the day it was assigned alongside),
   because that is when it is *due*; work that is never checked appears on the day it is assigned.
   Tests, and the reading, writing, preparing and reviewing a teacher lists for a day, are there on
   their own days. Class topics and activities are not: those are what happens in class, and live
   on the plan. */

export interface TodoItem {
  date: string;
  classId: string;
  className: string;
  /// CHECK ("checked in class"), DUE ("hand in"), TEST, WORK (assigned, never checked), or one of
  /// the kinds a teacher lists for the day: READ, WRITE, PREPARE, REVIEW.
  kind: PlanItemKind;
  title: string;
  /// The problems or pages, as written: "#1-5, 9-21".
  detail: string | null;
  count: number | null;
  /// When the work was set, if that day is one this reader may see.
  assignedOn: string | null;
  /// This item is from a week families cannot see yet; shown only to someone who works on the class.
  draft: boolean;
}

export interface WorkFacts {
  /// The first day it is assigned, when the reader may see that day.
  assignedOn: string | null;
  /// Whether any line anywhere checks it or collects it.
  hasDue: boolean;
}

const ON_THE_DAY: PlanItemKind[] = ["READ", "WRITE", "PREPARE", "REVIEW"];

/// The to-do items of one class's plan days, from `days` alone and the facts about its work.
/// `days` carry whether each is published; a draft day is left out unless the reader works on the class.
export function todoItems(
  cls: { classId: string; className: string; canSeeDrafts: boolean },
  days: PublishedDay[],
  facts: Map<string, WorkFacts>,
  from: string,
  to: string,
): TodoItem[] {
  const out: TodoItem[] = [];
  for (const day of days) {
    if (day.date < from || day.date > to || !isLessonDay(day.type)) continue;
    if (!day.published && !cls.canSeeDrafts) continue;
    for (const item of day.items) {
      const base = { date: day.date, classId: cls.classId, className: cls.className, draft: !day.published };
      const work = item.work ? facts.get(item.work.id) : undefined;
      if ((item.kind === "CHECK" || item.kind === "DUE") && item.work) {
        out.push({
          ...base,
          kind: item.kind,
          title: item.work.title,
          detail: item.shown,
          count: item.count,
          assignedOn: work?.assignedOn ?? null,
        });
      } else if (item.kind === "WORK" && item.work && !work?.hasDue) {
        out.push({ ...base, kind: "WORK", title: item.work.title, detail: item.shown ?? item.scope, count: item.count, assignedOn: day.date });
      } else if (item.kind === "TEST") {
        out.push({ ...base, kind: "TEST", title: item.text, detail: null, count: null, assignedOn: null });
      } else if (ON_THE_DAY.includes(item.kind)) {
        out.push({ ...base, kind: item.kind, title: item.text, detail: item.scope, count: null, assignedOn: null });
      }
    }
  }
  return out;
}

/// For each piece of work the days name: when it was first assigned (if the reader may see that
/// day) and whether anything ever checks or collects it.
export async function workFacts(
  sectionId: string,
  workIds: string[],
  canSeeDrafts: boolean,
): Promise<Map<string, WorkFacts>> {
  const facts = new Map<string, WorkFacts>();
  if (workIds.length === 0) return facts;
  const lines = await prisma.planItem.findMany({
    where: { workId: { in: workIds }, kind: { in: ["WORK", "CHECK", "DUE"] } },
    select: { workId: true, kind: true, day: { select: { date: true } } },
  });
  const assigned = new Map<string, string>();
  for (const line of lines) {
    const id = line.workId!;
    const entry = facts.get(id) ?? { assignedOn: null, hasDue: false };
    if (line.kind === "WORK") {
      const date = formatDay(line.day.date);
      if (!assigned.has(id) || date < assigned.get(id)!) assigned.set(id, date);
    } else entry.hasDue = true;
    facts.set(id, entry);
  }
  const dates = [...assigned.values()].sort();
  const published = dates.length > 0 ? await publishedWeekStarts(sectionId, dates[0]!, dates[dates.length - 1]!) : new Set<string>();
  for (const [id, date] of assigned) {
    const entry = facts.get(id) ?? { assignedOn: null, hasDue: false };
    entry.assignedOn = canSeeDrafts || published.has(weekStart(date)) ? date : null;
    facts.set(id, entry);
  }
  return facts;
}

/// One class's to-do items for the range, read the way `canSeeDrafts` allows.
export async function classTodo(
  schoolId: string,
  cls: { classId: string; className: string; canSeeDrafts: boolean },
  from: string,
  to: string,
): Promise<TodoItem[]> {
  parseDay(from);
  parseDay(to);
  const loaded = await loadPlan(schoolId, cls.classId, from, to);
  const days = withPublication(loaded, await publishedWeekStarts(cls.classId, from, to));
  const workIds = [...new Set(days.flatMap((d) => d.items.map((i) => i.work?.id)).filter((id): id is string => !!id))];
  const facts = await workFacts(cls.classId, workIds, cls.canSeeDrafts);
  return todoItems(cls, days, facts, from, to).sort(
    (a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className),
  );
}
