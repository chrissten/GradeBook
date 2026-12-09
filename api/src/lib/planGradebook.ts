import type { PlanRole } from "@prisma/client";
import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { weekStart } from "./calendar.js";
import { listWork } from "./planDb.js";
import { uniqueCode } from "./assignmentCode.js";
import { fillAssignmentCodes } from "./assignmentCodeDb.js";

/* The lesson plan feeding the gradebook.

   A class's plan names every piece of homework (assigned on one day, checked or due on
   another) and every test. A gradebook that "follows the plan" holds an assignment for each,
   on the day the plan says, so the teacher never types a homework assignment twice. The
   plan owns an assignment's name and dates; the gradebook owns everything about grading it
   (points, weight, category, status, marks). Quizzes, participation and anything else not in
   the plan are ordinary assignments added by hand.

   The sums are small enough to keep pure (`gradeItems`, `reconcile`) and test without a
   database; `syncPlanGradebooks` only reads the plan and applies what they decide. */

export const HOMEWORK_POINTS = 100;

export interface GradeItem {
  /// The assignment ID of a piece of homework (tests get theirs from the gradebook, by name).
  code?: string | null;
  /// "work:<id>" for a piece of homework, "test:<name>" for a test. Stable when a day moves.
  key: string;
  name: string;
  /// YYYY-MM-DD, or null when the plan has not put the work on a day.
  assignedOn: string | null;
  dueOn: string | null;
  role: PlanRole;
  /// Held back from families because the plan week that first shows it is a draft. Filled in by
  /// the sync (`withHidden`); the plan alone does not know which weeks are published.
  hidden?: boolean;
}

export interface PlanWorkInput {
  id: string;
  title: string;
  code?: string | null;
  assignedOn: string | null;
  dueOn: string | null;
}

export interface PlanTestInput {
  date: string;
  text: string;
}

const normalise = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/// The `planKey` of the gradebook assignment a test line makes: one per test name, whatever its day.
export const testPlanKey = (text: string) => `test:${normalise(text)}`;

/// A study session before a test is class business, not something to grade.
const isPreparation = (text: string) => /\bprep(aration)?\b/i.test(text);
const isFinal = (text: string) => /\bfinals?\b/i.test(text);

/// What a plan says should be in the gradebook: each piece of homework that is on a day, and
/// each test. A test written on two days ("Fall Semester Finals" on Tuesday and Thursday) is
/// one assignment, dated the first day.
export function gradeItems(input: { work: PlanWorkInput[]; tests: PlanTestInput[] }): GradeItem[] {
  const items: GradeItem[] = [];
  for (const work of input.work) {
    if (!work.assignedOn && !work.dueOn) continue;
    items.push({
      key: `work:${work.id}`,
      code: work.code ?? null,
      name: work.title,
      assignedOn: work.assignedOn,
      dueOn: work.dueOn,
      role: "HOMEWORK",
    });
  }

  const tests = new Map<string, GradeItem>();
  for (const test of [...input.tests].sort((a, b) => a.date.localeCompare(b.date))) {
    const name = test.text.replace(/\s+/g, " ").trim();
    if (!name || isPreparation(name)) continue;
    const key = testPlanKey(name);
    if (tests.has(key)) continue; // the later day of a two-day test
    tests.set(key, { key, name, assignedOn: test.date, dueOn: test.date, role: isFinal(name) ? "FINAL" : "TEST" });
  }
  return [...items, ...tests.values()];
}

/// The first day the plan shows an item: when it is assigned, or when it is due if that is earlier
/// or the only day. Its week being published is what lets a family see the assignment.
export const showsFrom = (item: GradeItem) =>
  [item.assignedOn, item.dueOn].filter((d): d is string => !!d).sort()[0] ?? null;

/// Each item marked hidden unless its first week is among the published ones.
export function withHidden(items: GradeItem[], publishedWeeks: Set<string>): GradeItem[] {
  return items.map((item) => {
    const first = showsFrom(item);
    return { ...item, hidden: !first || !publishedWeeks.has(weekStart(first)) };
  });
}

/// The day an item belongs to for choosing a term: when it is due, else when it is assigned.
export const itemDay = (item: GradeItem) => item.dueOn ?? item.assignedOn;

export interface ExistingAssignment {
  id: string;
  planKey: string;
  name: string;
  code?: string | null;
  assignedOn: string | null;
  dueOn: string | null;
  hidden: boolean;
  marks: number;
}

export interface Reconciled {
  create: GradeItem[];
  update: { id: string; name: string; code: string | null; assignedOn: string | null; dueOn: string | null; hidden: boolean }[];
  /// Gone from the plan with nothing marked: deleted.
  remove: string[];
  /// Gone from the plan but marked: kept as an ordinary assignment, so no mark is lost.
  unlink: string[];
}

/// What to change so a gradebook's plan-made assignments match `desired`.
export function reconcile(desired: GradeItem[], existing: ExistingAssignment[]): Reconciled {
  const wanted = new Map(desired.map((d) => [d.key, d]));
  const have = new Map(existing.map((e) => [e.planKey, e]));
  const result: Reconciled = { create: [], update: [], remove: [], unlink: [] };

  for (const item of desired) {
    const found = have.get(item.key);
    if (!found) {
      result.create.push(item);
    } else if (
      found.name !== item.name ||
      // A work's ID follows the plan; a test has none from the plan, and keeps whatever it has.
      (item.code != null && found.code !== item.code) ||
      found.assignedOn !== item.assignedOn ||
      found.dueOn !== item.dueOn ||
      found.hidden !== (item.hidden ?? false)
    ) {
      result.update.push({
        id: found.id,
        name: item.name,
        code: item.code ?? found.code ?? null,
        assignedOn: item.assignedOn,
        dueOn: item.dueOn,
        hidden: item.hidden ?? false,
      });
    }
  }
  for (const found of existing) {
    if (wanted.has(found.planKey)) continue;
    (found.marks > 0 ? result.unlink : result.remove).push(found.id);
  }
  return result;
}

/// Which plan role a category name means, for gradebooks copied from a template that does not
/// say: "Homework" and "Classwork" take homework, "Tests", "Quizzes" and the like take tests,
/// anything with "final" in it the semester final.
export function roleForCategory(name: string): PlanRole | null {
  if (/\bfinals?\b/i.test(name)) return "FINAL";
  if (/\b(homework|classwork)\b/i.test(name)) return "HOMEWORK";
  if (/\b(tests?|quiz(zes)?|exams?)\b/i.test(name)) return "TEST";
  return null;
}

/// The categories a new gradebook that follows the plan starts with. Weights are the school's
/// usual split and are changed per class in the gradebook's set-up.
export const PLAN_CATEGORIES: { name: string; weight: number; planRole: PlanRole | null; color: string }[] = [
  { name: "Homework", weight: 20, planRole: "HOMEWORK", color: "#2f7d6d" },
  { name: "Tests & Quizzes", weight: 60, planRole: "TEST", color: "#b5483a" },
  { name: "Class Participation", weight: 10, planRole: null, color: "#c08a2b" },
  { name: "Semester Final", weight: 10, planRole: "FINAL", color: "#4a5fa8" },
];

export interface SyncResult {
  created: number;
  updated: number;
  removed: number;
  /// Assignments the plan no longer names but that hold marks, so they stay.
  kept: number;
}

const toDate = (day: string | null) => (day ? parseDay(day) : null);

/// Brings every gradebook of a class that follows its plan into line with the plan. A gradebook
/// with a term takes only the items whose day falls inside the term, so a fall gradebook and a
/// spring one split the year between them. Cheap enough to run after every plan save.
export async function syncPlanGradebooks(sectionId: string): Promise<SyncResult> {
  const total: SyncResult = { created: 0, updated: 0, removed: 0, kept: 0 };
  const books = await prisma.gradebook.findMany({
    where: { sectionId, followsPlan: true, isTemplate: false },
    include: { term: true, categories: true },
  });
  if (books.length === 0) return total;

  const [work, testLines] = await Promise.all([
    listWork(sectionId),
    prisma.planItem.findMany({
      where: { kind: "TEST", day: { sectionId } },
      select: { text: true, day: { select: { date: true } } },
    }),
  ]);
  const published = new Set(
    (await prisma.planWeek.findMany({ where: { sectionId }, select: { weekStart: true } })).map((w) => formatDay(w.weekStart)),
  );
  const everything = withHidden(
    gradeItems({
      work: work.map((w) => ({ id: w.id, title: w.title, code: w.code, assignedOn: w.assignedOn, dueOn: w.dueOn })),
      tests: testLines.map((t) => ({ date: formatDay(t.day.date), text: t.text })),
    }),
    published,
  );

  for (const book of books) {
    const from = book.term ? formatDay(book.term.startDate) : null;
    const to = book.term ? formatDay(book.term.endDate) : null;
    const desired = everything.filter((item) => {
      const day = itemDay(item);
      return !book.term || (!!day && day >= from! && day <= to!);
    });

    const existing = await prisma.assignment.findMany({
      where: { gradebookId: book.id, planKey: { not: null } },
      select: {
        id: true,
        planKey: true,
        name: true,
        code: true,
        assignedOn: true,
        dueOn: true,
        hiddenByPlan: true,
        _count: { select: { scores: true } },
      },
    });
    const change = reconcile(
      desired,
      existing.map((e) => ({
        id: e.id,
        planKey: e.planKey!,
        name: e.name,
        code: e.code,
        assignedOn: e.assignedOn ? formatDay(e.assignedOn) : null,
        dueOn: e.dueOn ? formatDay(e.dueOn) : null,
        hidden: e.hiddenByPlan,
        marks: e._count.scores,
      })),
    );

    // An ID is unique in a gradebook, so one the plan wants that something else already holds (an
    // assignment typed by hand, say) is told apart rather than failing the whole sync.
    const held = new Map(
      (await prisma.assignment.findMany({ where: { gradebookId: book.id }, select: { id: true, code: true } })).map((a) => [a.id, a.code]),
    );
    const safeCode = (code: string | null | undefined, ownId?: string) => {
      if (!code) return null;
      const others = new Set([...held].filter(([id, c]) => id !== ownId && c).map(([, c]) => c!));
      const chosen = uniqueCode(code, others);
      held.set(ownId ?? `new:${chosen}`, chosen);
      return chosen;
    };

    await prisma.$transaction(async (tx) => {
      let position = await tx.assignment.count({ where: { gradebookId: book.id } });
      for (const item of change.create) {
        await tx.assignment.create({
          data: {
            gradebookId: book.id,
            code: safeCode(item.code),
            categoryId: book.categories.find((c) => c.planRole === item.role)?.id ?? null,
            name: item.name,
            pointsPossible: HOMEWORK_POINTS,
            weight: 1,
            assignedOn: toDate(item.assignedOn),
            dueOn: toDate(item.dueOn),
            status: "PUBLISHED",
            hiddenByPlan: item.hidden ?? false,
            planKey: item.key,
            position: position++,
          },
        });
      }
      for (const u of change.update) {
        await tx.assignment.update({
          where: { id: u.id },
          data: { name: u.name, code: safeCode(u.code, u.id), assignedOn: toDate(u.assignedOn), dueOn: toDate(u.dueOn), hiddenByPlan: u.hidden },
        });
      }
      if (change.remove.length > 0) await tx.assignment.deleteMany({ where: { id: { in: change.remove } } });
      if (change.unlink.length > 0) {
        // It becomes an ordinary assignment, which the plan no longer holds back.
        await tx.assignment.updateMany({
          where: { id: { in: change.unlink } },
          data: { planKey: null, hiddenByPlan: false },
        });
      }
    });

    total.created += change.create.length;
    total.updated += change.update.length;
    total.removed += change.remove.length;
    total.kept += change.unlink.length;
  }
  // A test the plan made, or anything else still without an ID, gets one from its name.
  await fillAssignmentCodes(sectionId);
  return total;
}
