import { prisma } from "./prisma.js";

/* Daily class participation, recorded from a phone with one tap.

   It is built out of the grade engine that already exists rather than beside it:
   each class day is one assignment in the class's "Participation" category, worth
   POINTS_POSSIBLE, and a tap writes that student's score on it. So weighting,
   averages, the family view and reports all work with no special cases. Absent is
   the ordinary ABS code, which the engine already leaves out of the average. */

/// The five taps, best first. The same words appear in the app.
export const PARTICIPATION_LEVELS = [
  { points: 4, label: "Excellent" },
  { points: 3, label: "Good" },
  { points: 2, label: "Fair" },
  { points: 1, label: "Weak" },
  { points: 0, label: "None" },
] as const;

export const POINTS_POSSIBLE = 4;
export const CATEGORY_NAME = "participation";
export const ABSENT_CODE = "ABS";

/// What a teacher starts with; after that the list is theirs to change.
export const DEFAULT_COMMENTS = [
  "Great participation",
  "Excellent question",
  "Helped a classmate",
  "Came prepared",
  "Not engaged in the task",
  "Off task",
  "Distracting others",
  "Came unprepared",
  "Student was sleeping in class",
];

/// A calendar day as the teacher's phone writes it: YYYY-MM-DD. Stored as that day at
/// midnight UTC, so the same day is the same value wherever the server runs.
export function parseDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? null : date;
}

/// "Participation · Mon Nov 9" — the name a day's assignment carries in the gradebook.
export function dayName(date: Date): string {
  const weekday = date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return `Participation · ${weekday} ${month} ${date.getUTCDate()}`;
}

export type Setup =
  | { ok: true; gradebookId: string; categoryId: string }
  | { ok: false; reason: string };

/// Which gradebook of a class holds its participation marks: one with a category
/// named "Participation", preferring the current term. Nothing is created on the
/// teacher's behalf, because a new category would change how the grade is worked out.
export async function findSetup(sectionId: string, schoolId: string): Promise<Setup> {
  const gradebooks = await prisma.gradebook.findMany({
    where: { sectionId, schoolId, isTemplate: false },
    include: { categories: true, term: true },
    orderBy: { createdAt: "desc" },
  });
  if (gradebooks.length === 0) {
    return { ok: false, reason: "This class has no gradebook yet. Create one on the website first." };
  }

  const withCategory = gradebooks
    .map((gradebook) => ({
      gradebook,
      category: gradebook.categories.find((c) => c.name.trim().toLowerCase() === CATEGORY_NAME),
    }))
    .filter((entry) => entry.category);
  if (withCategory.length === 0) {
    return {
      ok: false,
      reason:
        'This class\'s gradebook has no category called "Participation". Add one on the website (Set up → Categories), with the weight you want it to carry.',
    };
  }

  withCategory.sort((a, b) => Number(b.gradebook.term?.isCurrent ?? false) - Number(a.gradebook.term?.isCurrent ?? false));
  const chosen = withCategory[0];
  return { ok: true, gradebookId: chosen.gradebook.id, categoryId: chosen.category!.id };
}

/// The day's assignment, made on the first tap of the day and never twice: two
/// phones (or two fast taps) racing to be first take turns on a database lock.
export async function dayAssignment(setup: Extract<Setup, { ok: true }>, date: Date) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`participation:${setup.gradebookId}:${date.toISOString()}`}))`;

    const existing = await tx.assignment.findFirst({
      where: { gradebookId: setup.gradebookId, categoryId: setup.categoryId, assignedOn: date },
    });
    if (existing) return existing;

    const position = await tx.assignment.count({ where: { gradebookId: setup.gradebookId } });
    return tx.assignment.create({
      data: {
        gradebookId: setup.gradebookId,
        categoryId: setup.categoryId,
        name: dayName(date),
        pointsPossible: POINTS_POSSIBLE,
        weight: 1,
        assignedOn: date,
        dueOn: date,
        status: "PUBLISHED",
        position,
      },
    });
  });
}

export async function findDayAssignment(setup: Extract<Setup, { ok: true }>, date: Date) {
  return prisma.assignment.findFirst({
    where: { gradebookId: setup.gradebookId, categoryId: setup.categoryId, assignedOn: date },
  });
}

/// The teacher's remark list, seeded with the usual set the first time it is asked for.
export async function commentsFor(userId: string) {
  const count = await prisma.participationComment.count({ where: { userId } });
  if (count === 0) {
    await prisma.participationComment.createMany({
      data: DEFAULT_COMMENTS.map((text, index) => ({ userId, text, sortOrder: index + 1 })),
    });
  }
  return prisma.participationComment.findMany({
    where: { userId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
}
