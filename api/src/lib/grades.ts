import type { AssignmentStatus, CodeTreatment, GradingMode } from "@prisma/client";

/// Grade maths runs in plain numbers, not Decimal. Percentages are ratios of
/// small point totals, not money: nothing has to reconcile to the cent, and every
/// figure is rounded once on the way out.
///
/// Nothing here is capped at 100%. A teacher may type 105 on a 100-point test, and
/// a category — or the final grade — may land above 100. Extra credit is deliberate
/// information, so it survives to the report rather than being clamped away.

export interface CategoryInput {
  id: string;
  name: string;
  /// Percent of the final grade.
  weight: number;
  dropLowest: number;
}

export interface AssignmentInput {
  id: string;
  categoryId: string | null;
  pointsPossible: number;
  /// Relative weight within the category.
  weight: number;
  isExtraCredit: boolean;
  status: AssignmentStatus;
  dueOn: Date | null;
}

export interface ScoreInput {
  assignmentId: string;
  points: number | null;
  treatment: CodeTreatment | null;
  penaltyPercent: number | null;
}

export interface CategoryResult {
  categoryId: string;
  name: string;
  weight: number;
  /// Null when nothing in the category has been graded yet.
  percent: number | null;
  earned: number;
  possible: number;
  counted: number;
  droppedAssignmentIds: string[];
}

export interface StudentGrade {
  percent: number | null;
  letter: string | null;
  categories: CategoryResult[];
  /// Counts the grid badges are drawn from.
  pending: number;
  missing: number;
  ungraded: number;
}

export interface Band {
  letter: string;
  minPercent: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/// The percentage a mark loses. A mark flagged late loses the school's late penalty; otherwise a
/// code with a penalty of its own (points typed with MWP, from before the late flag) loses that.
/// The two never stack.
export function markPenalty(
  mark: { isLate: boolean; codePenaltyPercent: number | null },
  latePenaltyPercent: number,
): number | null {
  if (mark.isLate) return latePenaltyPercent;
  return mark.codePenaltyPercent;
}

/// What one mark contributes. `null` means the mark sits outside the average
/// entirely — excused, absent, pending, or simply not graded yet.
function contribution(
  assignment: AssignmentInput,
  score: ScoreInput | undefined,
): { earned: number; possible: number } | null {
  if (!score) return null;

  if (score.points !== null) {
    const penalty = score.penaltyPercent ?? 0;
    const earned = score.points * (1 - penalty / 100);
    // Extra credit adds to the numerator without enlarging the denominator.
    return { earned, possible: assignment.isExtraCredit ? 0 : assignment.pointsPossible };
  }

  // No number, so the code decides.
  if (score.treatment === "ZERO") {
    return { earned: 0, possible: assignment.isExtraCredit ? 0 : assignment.pointsPossible };
  }

  return null;
}

/// Drops the `dropLowest` weakest results in a category. Only fully graded marks
/// can be dropped, and an assignment with no denominator (extra credit) is never
/// a candidate — dropping it could only ever hurt.
function applyDropLowest(
  entries: { assignmentId: string; earned: number; possible: number; weight: number }[],
  dropLowest: number,
) {
  if (dropLowest <= 0) return { kept: entries, dropped: [] as string[] };

  const droppable = entries.filter((e) => e.possible > 0);
  if (droppable.length <= dropLowest) return { kept: entries, dropped: [] as string[] };

  const ranked = [...droppable].sort((a, b) => a.earned / a.possible - b.earned / b.possible);
  const dropped = new Set(ranked.slice(0, dropLowest).map((e) => e.assignmentId));

  return {
    kept: entries.filter((e) => !dropped.has(e.assignmentId)),
    dropped: [...dropped],
  };
}

export function letterFor(percent: number | null, bands: Band[]): string | null {
  if (percent === null) return null;
  const ordered = [...bands].sort((a, b) => b.minPercent - a.minPercent);
  return ordered.find((b) => percent >= b.minPercent)?.letter ?? null;
}

export function calculateStudentGrade(options: {
  mode: GradingMode;
  categories: CategoryInput[];
  assignments: AssignmentInput[];
  scores: ScoreInput[];
  bands?: Band[];
  now?: Date;
}): StudentGrade {
  const { mode, categories, bands = [], now = new Date() } = options;

  // Drafts and archived assignments are the teacher's business, not the grade's.
  const assignments = options.assignments.filter((a) => a.status === "PUBLISHED");
  const scoreByAssignment = new Map(options.scores.map((s) => [s.assignmentId, s]));

  let pending = 0;
  let missing = 0;
  let ungraded = 0;

  for (const assignment of assignments) {
    const score = scoreByAssignment.get(assignment.id);
    if (!score) {
      // An assignment nobody has graded is only worth chasing once it is due.
      if (!assignment.dueOn || assignment.dueOn <= now) ungraded += 1;
      continue;
    }
    if (score.points === null) {
      if (score.treatment === "PENDING") pending += 1;
      else if (score.treatment === "ZERO") missing += 1;
      else if (score.treatment === null) ungraded += 1;
    }
  }

  /// Every assignment lands in a bucket. TOTAL_POINTS is the same calculation
  /// with a single bucket weighted 100, which keeps one code path.
  const buckets: CategoryInput[] =
    mode === "TOTAL_POINTS"
      ? [{ id: "__all__", name: "All work", weight: 100, dropLowest: 0 }]
      : categories;

  const results: CategoryResult[] = [];

  for (const bucket of buckets) {
    const inBucket = assignments.filter((a) =>
      mode === "TOTAL_POINTS" ? true : a.categoryId === bucket.id,
    );

    const entries = inBucket.flatMap((assignment) => {
      const part = contribution(assignment, scoreByAssignment.get(assignment.id));
      if (!part) return [];
      return [{ assignmentId: assignment.id, weight: assignment.weight, ...part }];
    });

    const { kept, dropped } = applyDropLowest(entries, bucket.dropLowest);

    // Weight inside a category is relative: a 1.0 and a 3.0 count 1:3 whatever
    // their point values, so each mark is scaled by its own weight.
    const earned = kept.reduce((sum, e) => sum + e.earned * e.weight, 0);
    const possible = kept.reduce((sum, e) => sum + e.possible * e.weight, 0);

    results.push({
      categoryId: bucket.id,
      name: bucket.name,
      weight: bucket.weight,
      percent: possible > 0 ? round2((earned / possible) * 100) : null,
      earned: round2(earned),
      possible: round2(possible),
      counted: kept.length,
      droppedAssignmentIds: dropped,
    });
  }

  // A category with nothing graded yet cannot pull the grade down, so the weights
  // of the categories that do have marks are renormalised over what is left.
  const live = results.filter((r) => r.percent !== null && r.weight > 0);
  const weightSum = live.reduce((sum, r) => sum + r.weight, 0);

  const percent =
    weightSum > 0
      ? round2(live.reduce((sum, r) => sum + (r.percent as number) * r.weight, 0) / weightSum)
      : null;

  return {
    percent,
    letter: letterFor(percent, bands),
    categories: results,
    pending,
    missing,
    ungraded,
  };
}

/// Weights that do not add to 100 are a setup mistake worth showing the teacher,
/// but never one worth refusing to grade over — the average renormalises anyway.
export function weightWarning(categories: CategoryInput[]): string | null {
  if (categories.length === 0) return null;
  const total = categories.reduce((sum, c) => sum + c.weight, 0);
  if (Math.abs(total - 100) < 0.01) return null;
  return `Category weights add up to ${round2(total)}%, not 100%.`;
}
