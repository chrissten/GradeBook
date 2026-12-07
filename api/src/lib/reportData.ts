import { prisma } from "./prisma.js";
import {
  isAdmin,
  isFamily,
  sectionIdsForTeacher,
  studentIdsForFamily,
  type Caller,
} from "./access.js";
import { loadGrid } from "./grid.js";
import { periodDates, termPeriod, termWhere, type Period } from "./period.js";
import { forbidden } from "./errors.js";
import { teacherName } from "./teacherName.js";

/* The data behind every report. Each finder here decides, once, what a given
   caller may see; the routes only format the result (JSON for the screen, a
   spreadsheet for a file), so an export can never be a way around who may see
   what. */

/// The marks that mean "this work still owes the class something".
export const SPECIAL_CODES = ["MWP", "MWA", "MUR", "INC", "REDO"] as const;
/// What a teacher's special-marks report shows unless they ask for more.
export const TEACHER_DEFAULT_CODES = ["MWP", "MWA", "MUR"] as const;

const DAY = 86_400_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// --- Special marks ----------------------------------------------------------

export interface SpecialMarkRow {
  scoreId: string;
  studentId: string;
  studentName: string;
  classId: string | null;
  className: string;
  gradebookId: string;
  gradebookName: string;
  teacherIds: string[];
  teacherNames: string[];
  assignmentId: string;
  assignmentName: string;
  dueOn: string | null;
  code: string;
  codeLabel: string;
  comment: string | null;
  /// When the mark was last set, so "outstanding for N days" can be worked out.
  markedOn: string;
  daysOutstanding: number;
}

export interface SpecialMarkFilters {
  codes?: string[];
  classId?: string;
  studentId?: string;
  teacherId?: string;
  termId?: string;
}

/// Every mark carrying one of the special codes, within the caller's window:
/// everything for an administrator, the classes they teach for a teacher, and for
/// a family only their own children's published gradebooks.
export async function findSpecialMarks(
  caller: Caller,
  filters: SpecialMarkFilters = {},
): Promise<SpecialMarkRow[]> {
  const codes = filters.codes?.length
    ? filters.codes
    : isAdmin(caller) || caller.role === "TEACHER"
      ? [...TEACHER_DEFAULT_CODES]
      : [...SPECIAL_CODES];

  const gradebookScope: Record<string, unknown> = {
    schoolId: caller.schoolId,
    isTemplate: false,
    sectionId: filters.classId ?? { not: null },
    ...termWhere(filters.termId),
  };
  // A year-long gradebook is narrowed to the term by due date; one tied to a term is not.
  const period = await termPeriod(filters.termId);
  let studentScope: string[] | undefined;

  if (isFamily(caller)) {
    gradebookScope.publishGrades = true;
    studentScope = await studentIdsForFamily(caller);
  } else if (!isAdmin(caller)) {
    const mine = await sectionIdsForTeacher(caller.id);
    if (filters.classId && !mine.includes(filters.classId)) {
      throw forbidden("You do not teach that class");
    }
    gradebookScope.sectionId = filters.classId ?? { in: mine };
  }

  if (filters.teacherId && (isAdmin(caller) || filters.teacherId === caller.id)) {
    gradebookScope.section = { teachers: { some: { teacherId: filters.teacherId } } };
  }
  if (filters.studentId) {
    if (studentScope && !studentScope.includes(filters.studentId)) {
      throw forbidden("That is not your student");
    }
    studentScope = [filters.studentId];
  }

  const scores = await prisma.score.findMany({
    where: {
      code: { schoolId: caller.schoolId, code: { in: codes } },
      assignment: {
        status: "PUBLISHED",
        ...(isFamily(caller) ? { hiddenByPlan: false } : {}),
        gradebook: gradebookScope,
        ...(period ? { OR: [{ gradebook: { termId: { not: null } } }, { dueOn: periodDates(period) }] } : {}),
      },
      student: { isActive: true },
      ...(studentScope ? { studentId: { in: studentScope } } : {}),
    },
    include: {
      code: true,
      student: true,
      assignment: {
        include: {
          gradebook: {
            include: { section: { include: { teachers: { include: { teacher: true } } } } },
          },
        },
      },
    },
  });

  // A student who has dropped the class no longer owes it anything.
  const enrolled = await prisma.enrollment.findMany({
    where: {
      droppedOn: null,
      studentId: { in: [...new Set(scores.map((s) => s.studentId))] },
      sectionId: { in: [...new Set(scores.map((s) => s.assignment.gradebook.sectionId ?? ""))] },
    },
    select: { studentId: true, sectionId: true },
  });
  const active = new Set(enrolled.map((e) => `${e.sectionId}:${e.studentId}`));

  const now = Date.now();
  return scores
    .filter((s) => active.has(`${s.assignment.gradebook.sectionId}:${s.studentId}`))
    .map((s) => {
      const gradebook = s.assignment.gradebook;
      const section = gradebook.section;
      return {
        scoreId: s.id,
        studentId: s.studentId,
        studentName: `${s.student.lastName}, ${s.student.preferredName ?? s.student.firstName}`,
        classId: gradebook.sectionId,
        className: section?.name ?? gradebook.name,
        gradebookId: gradebook.id,
        gradebookName: gradebook.name,
        teacherIds: (section?.teachers ?? []).map((t) => t.teacherId),
        teacherNames: (section?.teachers ?? []).map(
          (t) => teacherName(t.teacher),
        ),
        assignmentId: s.assignmentId,
        assignmentName: s.assignment.name,
        dueOn: iso(s.assignment.dueOn),
        code: s.code!.code,
        codeLabel: s.code!.label,
        comment: s.comment,
        markedOn: s.updatedAt.toISOString(),
        daysOutstanding: Math.max(0, Math.floor((now - s.updatedAt.getTime()) / DAY)),
      };
    })
    .sort(
      (a, b) =>
        a.className.localeCompare(b.className) ||
        a.studentName.localeCompare(b.studentName) ||
        (a.dueOn ?? "").localeCompare(b.dueOn ?? ""),
    );
}

export type SpecialGroupBy = "class" | "student" | "teacher";

export interface SpecialGroup {
  key: string;
  label: string;
  rows: SpecialMarkRow[];
}

/// The same rows, folded by class, by student or by teacher. A class with two
/// teachers appears under both, because both have the follow-up to do.
export function groupSpecialMarks(rows: SpecialMarkRow[], by: SpecialGroupBy): SpecialGroup[] {
  const groups = new Map<string, SpecialGroup>();
  const add = (key: string, label: string, row: SpecialMarkRow) => {
    const group = groups.get(key) ?? { key, label, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  };

  for (const row of rows) {
    if (by === "class") add(row.gradebookId, row.className, row);
    else if (by === "student") add(row.studentId, row.studentName, row);
    else if (row.teacherIds.length === 0) add("none", "No teacher assigned", row);
    else row.teacherIds.forEach((id, i) => add(id, row.teacherNames[i], row));
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// --- Assignments with no grade entry ---------------------------------------

export interface UngradedAssignment {
  gradebookId: string;
  gradebookName: string;
  classId: string | null;
  className: string;
  assignmentId: string;
  assignmentName: string;
  dueOn: string | null;
  /// Handed in and waiting to be marked, as opposed to simply not entered.
  handedIn: boolean;
  roster: number;
  /// Students with no mark and no code on this assignment.
  withoutEntry: number;
  students: string[];
}

/// Published assignments where some student has neither points nor a code. Only
/// work that is already due (or has no due date) counts, matching the "ungraded"
/// badge in the grid; `includeNotDue` shows the rest.
export async function findUngraded(
  caller: Caller,
  options: { classId?: string; includeNotDue?: boolean } = {},
): Promise<UngradedAssignment[]> {
  const scope: Record<string, unknown> = {
    schoolId: caller.schoolId,
    isTemplate: false,
    sectionId: options.classId ?? { not: null },
  };
  if (!isAdmin(caller)) {
    const mine = await sectionIdsForTeacher(caller.id);
    if (options.classId && !mine.includes(options.classId)) {
      throw forbidden("You do not teach that class");
    }
    scope.sectionId = options.classId ?? { in: mine };
  }

  const gradebooks = await prisma.gradebook.findMany({
    where: { ...scope, section: { isActive: true } },
    include: {
      section: {
        include: {
          enrollments: { where: { droppedOn: null, student: { isActive: true } }, include: { student: true } },
        },
      },
      assignments: {
        where: { status: "PUBLISHED" },
        include: { scores: { select: { studentId: true, points: true, codeId: true } } },
        orderBy: [{ dueOn: "asc" }, { position: "asc" }],
      },
    },
    orderBy: { name: "asc" },
  });

  const now = new Date();
  const out: UngradedAssignment[] = [];
  for (const gradebook of gradebooks) {
    const roster = gradebook.section?.enrollments ?? [];
    for (const assignment of gradebook.assignments) {
      if (!options.includeNotDue && assignment.dueOn && assignment.dueOn > now) continue;
      const entered = new Set(
        assignment.scores.filter((s) => s.points !== null || s.codeId !== null).map((s) => s.studentId),
      );
      const missing = roster.filter((e) => !entered.has(e.studentId));
      if (missing.length === 0) continue;
      out.push({
        gradebookId: gradebook.id,
        gradebookName: gradebook.name,
        classId: gradebook.sectionId,
        className: gradebook.section?.name ?? gradebook.name,
        assignmentId: assignment.id,
        assignmentName: assignment.name,
        dueOn: iso(assignment.dueOn),
        handedIn: assignment.pendingSince !== null,
        roster: roster.length,
        withoutEntry: missing.length,
        students: missing
          .map((e) => `${e.student.lastName}, ${e.student.preferredName ?? e.student.firstName}`)
          .sort(),
      });
    }
  }
  return out;
}

// --- The gradebook report ---------------------------------------------------

export interface ReportMark {
  points: number | null;
  /// Handed in late: `points` is before the school's late penalty.
  isLate: boolean;
  /// Percent of the points possible, when there are points.
  percent: number | null;
  code: string | null;
  codeLabel: string | null;
  comment: string | null;
  /// graded: has points. coded: only a code. handed-in: collected, not marked.
  /// not-graded: nothing entered.
  state: "graded" | "coded" | "handed-in" | "not-graded";
}

export interface ReportAssignment {
  id: string;
  name: string;
  category: string | null;
  dueOn: string | null;
  pointsPossible: number;
  isExtraCredit: boolean;
  /// The class's mean on this assignment, counting numbers and zero-codes.
  average: number | null;
}

export interface GradebookReport {
  gradebookId: string;
  gradebookName: string;
  classId: string | null;
  className: string;
  termName: string | null;
  teacherNames: string[];
  gradingMode: string;
  categories: { name: string; weight: number }[];
  assignments: ReportAssignment[];
  rows: {
    studentId: string;
    studentName: string;
    marks: Record<string, ReportMark>;
    percent: number | null;
    letter: string | null;
    missing: number;
    pending: number;
  }[];
  /// The mean of the students' averages.
  classAverage: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/// One gradebook as a report: every assignment (date, category, points), every
/// student's mark with its code and the teacher's remark, each student's average
/// by the gradebook's weights, and the class average on each assignment.
export async function buildGradebookReport(
  gradebookId: string,
  options: { onlyStudentIds?: string[]; publishedOnly?: boolean; period?: Period } = {},
): Promise<GradebookReport> {
  const [grid, gradebook] = await Promise.all([
    loadGrid({
      gradebookId,
      onlyStudentIds: options.onlyStudentIds,
      publishedOnly: options.publishedOnly,
      period: options.period,
    }),
    prisma.gradebook.findUniqueOrThrow({
      where: { id: gradebookId },
      include: {
        term: true,
        section: { include: { teachers: { include: { teacher: true } } } },
      },
    }),
  ]);

  const codeRows = await prisma.gradeCode.findMany({ where: { schoolId: gradebook.schoolId } });
  const codeById = new Map(codeRows.map((c) => [c.id, c]));
  const categoryName = new Map(grid.categories.map((c) => [c.id, c.name]));

  const assignmentSums = new Map<string, { total: number; n: number }>();

  const rows = grid.rows.map((row) => {
    const byAssignment = new Map(row.scores.map((s) => [s.assignmentId, s]));
    const marks: Record<string, ReportMark> = {};

    for (const assignment of grid.assignments) {
      const score = byAssignment.get(assignment.id);
      const code = score?.codeId ? codeById.get(score.codeId) : undefined;
      const points = score?.points ?? null;
      const percent =
        points !== null && assignment.pointsPossible > 0
          ? round1((points / assignment.pointsPossible) * 100)
          : null;

      let state: ReportMark["state"] = "not-graded";
      if (points !== null) state = "graded";
      else if (code) state = "coded";
      else if (assignment.isPending) state = "handed-in";

      marks[assignment.id] = {
        points,
        isLate: score?.isLate ?? false,
        percent,
        code: code?.code ?? null,
        codeLabel: code?.label ?? null,
        comment: score?.comment ?? null,
        state,
      };

      // What counts toward the assignment's average: a number, or a zero-code.
      const counted = percent !== null ? percent : code?.treatment === "ZERO" ? 0 : null;
      if (counted !== null) {
        const sum = assignmentSums.get(assignment.id) ?? { total: 0, n: 0 };
        sum.total += counted;
        sum.n += 1;
        assignmentSums.set(assignment.id, sum);
      }
    }

    return {
      studentId: row.student.id,
      studentName: row.student.displayName,
      marks,
      percent: row.grade.percent === null ? null : round1(row.grade.percent),
      letter: row.grade.letter,
      missing: row.grade.missing,
      pending: row.grade.pending,
    };
  });

  const percents = rows.map((r) => r.percent).filter((p): p is number => p !== null);

  return {
    gradebookId: gradebook.id,
    gradebookName: gradebook.name,
    classId: gradebook.sectionId,
    className: gradebook.section?.name ?? gradebook.name,
    termName: gradebook.term?.name ?? null,
    teacherNames: (gradebook.section?.teachers ?? []).map(
      (t) => teacherName(t.teacher),
    ),
    gradingMode: gradebook.gradingMode,
    categories: grid.categories.map((c) => ({ name: c.name, weight: c.weight })),
    assignments: grid.assignments.map((a) => {
      const sum = assignmentSums.get(a.id);
      return {
        id: a.id,
        name: a.name,
        category: a.categoryId ? (categoryName.get(a.categoryId) ?? null) : null,
        dueOn: a.dueOn,
        pointsPossible: a.pointsPossible,
        isExtraCredit: a.isExtraCredit,
        average: sum && sum.n > 0 ? round1(sum.total / sum.n) : null,
      };
    }),
    rows,
    classAverage: percents.length ? round1(percents.reduce((a, b) => a + b, 0) / percents.length) : null,
  };
}
