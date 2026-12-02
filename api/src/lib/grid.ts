import { prisma } from "./prisma.js";
import { periodDates, type Period } from "./period.js";
import { FAMILY_VISIBLE_ASSIGNMENT } from "./visibility.js";
import { calculateStudentGrade, type StudentGrade } from "./grades.js";
import {
  serializeAssignment,
  serializeCategory,
  serializeScore,
  serializeStudent,
} from "./serialize.js";

export interface GridOptions {
  gradebookId: string;
  /// Narrows the grid to one family's children; teachers pass nothing.
  onlyStudentIds?: string[];
  /// Families never see drafts, and drafts count for nothing either way.
  publishedOnly?: boolean;
  /// Only the work due in this stretch of the year (a week, a quarter, a semester). Work with no
  /// due date belongs to no stretch, so it shows only when no period is asked for. Marks and
  /// grades add up over what is shown.
  period?: Period;
}

/// One read of everything a gradebook screen needs: roster, assignments, marks,
/// and the grade each of those adds up to. The grid is the screen teachers live
/// in, so it is assembled in a single pass rather than a request per cell.
export async function loadGrid(options: GridOptions) {
  const { gradebookId, onlyStudentIds, publishedOnly, period } = options;

  const gradebook = await prisma.gradebook.findUniqueOrThrow({
    where: { id: gradebookId },
    include: {
      categories: { orderBy: { position: "asc" } },
      scale: { include: { bands: true } },
    },
  });

  const [assignments, enrollments] = await Promise.all([
    prisma.assignment.findMany({
      where: {
        gradebookId,
        ...(period ? { dueOn: periodDates(period) } : {}),
        ...(publishedOnly ? FAMILY_VISIBLE_ASSIGNMENT : { status: { in: ["DRAFT", "PUBLISHED"] as const } }),
      },
      include: {
        _count: { select: { scores: true, homework: { where: { completedAt: null } } } },
      },
      orderBy: [{ dueOn: "asc" }, { position: "asc" }, { createdAt: "asc" }],
    }),
    gradebook.sectionId
      ? prisma.enrollment.findMany({
          where: {
            sectionId: gradebook.sectionId,
            droppedOn: null,
            studentId: onlyStudentIds ? { in: onlyStudentIds } : undefined,
          },
          include: { student: true },
          orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }],
        })
      : Promise.resolve([]),
  ]);

  const scores = await prisma.score.findMany({
    where: {
      assignmentId: { in: assignments.map((a) => a.id) },
      studentId: { in: enrollments.map((e) => e.studentId) },
    },
    include: { code: true },
  });

  // Excuses still waiting on an administrator. A family never sees these: they
  // are a teacher's request, not a decision.
  const excuseRequests = publishedOnly
    ? []
    : await prisma.excuseRequest.findMany({
        where: {
          status: "PENDING",
          assignmentId: { in: assignments.map((a) => a.id) },
          studentId: { in: enrollments.map((e) => e.studentId) },
        },
        include: { code: { select: { code: true } } },
      });

  const scoresByStudent = new Map<string, typeof scores>();
  for (const score of scores) {
    const list = scoresByStudent.get(score.studentId) ?? [];
    list.push(score);
    scoresByStudent.set(score.studentId, list);
  }

  const categoryInputs = gradebook.categories.map((c) => ({
    id: c.id,
    name: c.name,
    weight: Number(c.weight),
    dropLowest: c.dropLowest,
  }));

  const assignmentInputs = assignments.map((a) => ({
    id: a.id,
    categoryId: a.categoryId,
    pointsPossible: Number(a.pointsPossible),
    weight: Number(a.weight),
    isExtraCredit: a.isExtraCredit,
    status: a.status,
    dueOn: a.dueOn,
  }));

  const bands = (gradebook.scale?.bands ?? []).map((b) => ({
    letter: b.letter,
    minPercent: Number(b.minPercent),
  }));

  const rows = enrollments.map((enrollment) => {
    const studentScores = scoresByStudent.get(enrollment.studentId) ?? [];
    const grade: StudentGrade = calculateStudentGrade({
      mode: gradebook.gradingMode,
      categories: categoryInputs,
      assignments: assignmentInputs,
      scores: studentScores.map((s) => ({
        assignmentId: s.assignmentId,
        points: s.points === null ? null : Number(s.points),
        treatment: s.code?.treatment ?? null,
        penaltyPercent: s.code?.penaltyPercent === undefined || s.code?.penaltyPercent === null
          ? null
          : Number(s.code.penaltyPercent),
      })),
      bands,
    });

    return {
      student: serializeStudent(enrollment.student),
      scores: studentScores.map(serializeScore),
      grade,
    };
  });

  return {
    categories: gradebook.categories.map(serializeCategory),
    assignments: assignments.map((a) => serializeAssignment(a, { withCode: !publishedOnly })),
    excuseRequests: excuseRequests.map((r) => ({
      id: r.id,
      assignmentId: r.assignmentId,
      studentId: r.studentId,
      code: r.code.code,
      reason: r.reason,
    })),
    rows,
  };
}
