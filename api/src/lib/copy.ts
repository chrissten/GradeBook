import type { Prisma } from "@prisma/client";
import { badRequest } from "./errors.js";

export type CopyMode = "MERGE" | "REPLACE";

export interface CopyOptions {
  sourceId: string;
  targetId: string;
  /// Categories and their weights always come across — they are the shape of the
  /// gradebook. Assignments are optional: sometimes a teacher wants last year's
  /// weighting with this year's work.
  includeAssignments: boolean;
  mode: CopyMode;
  /// Shifts every due date by this many days, so last year's calendar lands on
  /// this year's. Assignments with no due date stay without one.
  shiftDueDatesByDays?: number;
  /// Copy drafts too, or only the assignments that actually count.
  includeDrafts?: boolean;
}

export interface CopyResult {
  categoriesCreated: number;
  categoriesMatched: number;
  assignmentsCreated: number;
  assignmentsSkipped: number;
}

const shiftDate = (date: Date | null, days: number | undefined) => {
  if (!date || !days) return date;
  return new Date(date.getTime() + days * 86_400_000);
};

/// Copies the *shape* of one gradebook into another: categories with their
/// weights, and optionally the assignments inside them. Marks are never copied —
/// a grade belongs to the student who earned it, in the class where they earned
/// it, and nowhere else.
///
/// Categories match by name, which is what a teacher means by "the same
/// category". MERGE keeps what is already there and adds what is missing;
/// REPLACE clears the target first, and is refused once any mark exists, because
/// deleting an assignment takes its scores with it.
export async function copyGradebookContents(
  tx: Prisma.TransactionClient,
  options: CopyOptions,
): Promise<CopyResult> {
  const { sourceId, targetId, includeAssignments, mode } = options;
  if (sourceId === targetId) throw badRequest("A gradebook cannot be copied into itself");

  const source = await tx.gradebook.findUnique({
    where: { id: sourceId },
    include: {
      categories: { orderBy: { position: "asc" } },
      assignments: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
    },
  });
  const target = await tx.gradebook.findUnique({
    where: { id: targetId },
    include: { categories: true, assignments: { select: { id: true, name: true } } },
  });
  if (!source || !target) throw badRequest("Both gradebooks have to exist");
  if (source.schoolId !== target.schoolId) throw badRequest("Gradebooks belong to different schools");

  if (mode === "REPLACE") {
    const marks = await tx.score.count({ where: { assignment: { gradebookId: targetId } } });
    if (marks > 0) {
      throw badRequest(
        "This gradebook already has marks in it. Copy in as a merge, or clear the marks first.",
      );
    }
    await tx.assignment.deleteMany({ where: { gradebookId: targetId } });
    await tx.category.deleteMany({ where: { gradebookId: targetId } });
    target.categories = [];
    target.assignments = [];
  }

  const result: CopyResult = {
    categoriesCreated: 0,
    categoriesMatched: 0,
    assignmentsCreated: 0,
    assignmentsSkipped: 0,
  };

  // Map each source category onto a target category of the same name, creating it
  // when the target has nothing to match.
  const byName = new Map(target.categories.map((c) => [c.name.toLowerCase(), c]));
  const categoryMap = new Map<string, string>();
  let position = target.categories.length;

  for (const category of source.categories) {
    const match = byName.get(category.name.toLowerCase());
    if (match) {
      categoryMap.set(category.id, match.id);
      result.categoriesMatched += 1;
      continue;
    }
    const created = await tx.category.create({
      data: {
        gradebookId: targetId,
        name: category.name,
        weight: category.weight,
        dropLowest: category.dropLowest,
        color: category.color,
        position: position++,
      },
    });
    categoryMap.set(category.id, created.id);
    result.categoriesCreated += 1;
  }

  if (!includeAssignments) return result;

  const existingNames = new Set(target.assignments.map((a) => a.name.toLowerCase()));
  let assignmentPosition = target.assignments.length;

  for (const assignment of source.assignments) {
    if (assignment.status === "ARCHIVED") continue;
    if (assignment.status === "DRAFT" && !options.includeDrafts) continue;

    // Copying the same source twice should not double the list; a name already in
    // the target is taken as the same piece of work.
    if (existingNames.has(assignment.name.toLowerCase())) {
      result.assignmentsSkipped += 1;
      continue;
    }

    await tx.assignment.create({
      data: {
        gradebookId: targetId,
        categoryId: assignment.categoryId ? (categoryMap.get(assignment.categoryId) ?? null) : null,
        name: assignment.name,
        description: assignment.description,
        pointsPossible: assignment.pointsPossible,
        weight: assignment.weight,
        assignedOn: shiftDate(assignment.assignedOn, options.shiftDueDatesByDays),
        dueOn: shiftDate(assignment.dueOn, options.shiftDueDatesByDays),
        // A copied assignment starts where the original was, minus any marks.
        status: assignment.status,
        isExtraCredit: assignment.isExtraCredit,
        position: assignmentPosition++,
        copiedFromId: assignment.id,
      },
    });
    existingNames.add(assignment.name.toLowerCase());
    result.assignmentsCreated += 1;
  }

  return result;
}
