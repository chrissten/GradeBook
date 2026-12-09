import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { isLessonDay, weekStart } from "./calendar.js";
import { loadPlan } from "./planDb.js";
import { publishedWeekStarts, type PublishedDay, withPublication } from "./planPublication.js";
import type { PlanItemKind } from "./plans.js";
import { testPlanKey } from "./planGradebook.js";
import { FAMILY_VISIBLE_ASSIGNMENT } from "./visibility.js";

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
  /// The `planKey` of the gradebook assignment the plan made for this item, if it makes one:
  /// "work:<id>" for homework, "test:<name>" for a test. How its status is found.
  planKey: string | null;
}

/* Where one child stands on one item, worked out from what the school already records, so nobody
   ticks anything: the gradebook assignment the plan made for it (same work, same ID), that child's
   mark on it, and what they handed in through the homework dropbox or a teacher filed for them.

   - GRADED: there is a mark in a gradebook whose grades the teacher has published.
   - MISSING: the teacher marked it with a code that counts as zero ("M") and no points.
   - HANDED_IN: work is in and not marked yet (or marked in a gradebook families cannot see yet).
   - NOT_IN: its day has passed and there is no mark and nothing handed in. Never said of a test
     (nothing is handed in for one), nor when a mark exists that the family may not see.
   An item with no gradebook assignment behind it (reading, a line the gradebook does not follow)
   has no status: the list cannot know. */

export type TodoState = "GRADED" | "MISSING" | "HANDED_IN" | "NOT_IN";

export interface TodoStatus {
  state: TodoState;
  /// The mark as a family reads it: "9/10", "9/10 late", "Excused". GRADED and MISSING only.
  mark: string | null;
  /// The gradebook holding the mark, so the list can open the class's marks. GRADED and MISSING only.
  gradebookId: string | null;
  /// When work was last handed in for it, if ever.
  handedInAt: string | null;
}

/// What one gradebook assignment the plan made knows about one child.
export interface WorkRecord {
  gradebookId: string;
  pointsPossible: number;
  /// Whether the teacher has published this gradebook's grades to families.
  gradesPublished: boolean;
  score: { points: number | null; isLate: boolean; code: { code: string; label: string; treatment: "ZERO" | "EXCLUDED" | "PENDING" } | null } | null;
  handedInAt: Date | null;
}

const number = (value: number) => String(Math.round(value * 100) / 100);

/// The mark as a family reads it, or null for a score row that holds nothing.
export function familyMark(record: WorkRecord): string | null {
  const score = record.score;
  if (!score) return null;
  if (score.points !== null) {
    const base = `${number(score.points)}/${number(record.pointsPossible)}`;
    if (score.code) return `${base} ${score.code.label}`;
    return score.isLate ? `${base} late` : base;
  }
  return score.code?.label ?? null;
}

/// One child's status on one item, from the records of the gradebook assignments behind it.
/// `today` is the school's date; an item dated before it whose work is not in is NOT_IN.
export function todoStatus(item: Pick<TodoItem, "kind" | "date" | "planKey">, records: WorkRecord[], today: string): TodoStatus | null {
  if (!item.planKey || records.length === 0) return null;
  const handed = records.map((r) => r.handedInAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  const handedInAt = handed ? handed.toISOString() : null;

  let unseenMark = false;
  for (const record of records) {
    const mark = familyMark(record);
    if (mark === null) continue;
    if (!record.gradesPublished) {
      unseenMark = true;
      continue;
    }
    const missing = record.score!.points === null && record.score!.code?.treatment === "ZERO";
    return { state: missing ? "MISSING" : "GRADED", mark, gradebookId: record.gradebookId, handedInAt };
  }
  if (handedInAt || unseenMark) return { state: "HANDED_IN", mark: null, gradebookId: null, handedInAt };
  if (item.kind !== "TEST" && item.date < today) return { state: "NOT_IN", mark: null, gradebookId: null, handedInAt: null };
  return null;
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
      const base = { date: day.date, classId: cls.classId, className: cls.className, draft: !day.published, planKey: null };
      const work = item.work ? facts.get(item.work.id) : undefined;
      if ((item.kind === "CHECK" || item.kind === "DUE") && item.work) {
        out.push({
          ...base,
          kind: item.kind,
          planKey: `work:${item.work.id}`,
          title: item.work.title,
          detail: item.shown,
          count: item.count,
          assignedOn: work?.assignedOn ?? null,
        });
      } else if (item.kind === "WORK" && item.work && !work?.hasDue) {
        out.push({ ...base, kind: "WORK", planKey: `work:${item.work.id}`, title: item.work.title, detail: item.shown ?? item.scope, count: item.count, assignedOn: day.date });
      } else if (item.kind === "TEST") {
        out.push({ ...base, kind: "TEST", planKey: testPlanKey(item.text), title: item.text, detail: null, count: null, assignedOn: null });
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

/// What the gradebook and the dropbox know of one child's work in one class, by `planKey`: every
/// assignment a gradebook of the class made from the plan for those keys, that families may see.
export async function workRecords(studentId: string, classId: string, planKeys: string[]): Promise<Map<string, WorkRecord[]>> {
  const out = new Map<string, WorkRecord[]>();
  const keys = [...new Set(planKeys)];
  if (keys.length === 0) return out;
  const assignments = await prisma.assignment.findMany({
    where: { planKey: { in: keys }, ...FAMILY_VISIBLE_ASSIGNMENT, gradebook: { sectionId: classId, isTemplate: false } },
    select: {
      planKey: true,
      pointsPossible: true,
      gradebookId: true,
      gradebook: { select: { publishGrades: true } },
      scores: {
        where: { studentId },
        select: { points: true, isLate: true, code: { select: { code: true, label: true, treatment: true } } },
      },
      homework: { where: { studentId }, select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  for (const a of assignments) {
    const score = a.scores[0];
    const list = out.get(a.planKey!) ?? [];
    list.push({
      gradebookId: a.gradebookId,
      pointsPossible: Number(a.pointsPossible),
      gradesPublished: a.gradebook.publishGrades,
      score: score ? { points: score.points === null ? null : Number(score.points), isLate: score.isLate, code: score.code } : null,
      handedInAt: a.homework[0]?.createdAt ?? null,
    });
    out.set(a.planKey!, list);
  }
  return out;
}
