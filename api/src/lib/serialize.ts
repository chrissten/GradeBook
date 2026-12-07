import type {
  Assignment,
  Category,
  CourseSection,
  GradeCode,
  Gradebook,
  Notification,
  Prisma,
  Score,
  Student,
  Term,
  User,
} from "@prisma/client";

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

export function serializeUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    honorific: user.honorific,
    name: `${user.firstName} ${user.lastName}`,
    role: user.role,
    schoolId: user.schoolId,
    studentId: user.studentId,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt.toISOString(),
  };
}

export function serializeStudent(student: Student) {
  return {
    id: student.id,
    studentNumber: student.studentNumber,
    firstName: student.firstName,
    lastName: student.lastName,
    preferredName: student.preferredName,
    /// What the grid actually prints in the name column.
    displayName: `${student.lastName}, ${student.preferredName ?? student.firstName}`,
    gradeLevel: student.gradeLevel,
    isActive: student.isActive,
  };
}

export function serializeSection(
  section: CourseSection & { _count?: { enrollments: number }; teachers?: { teacherId: string }[] },
) {
  return {
    id: section.id,
    name: section.name,
    subject: section.subject,
    idCode: section.idCode,
    period: section.period,
    room: section.room,
    gradeLevel: section.gradeLevel,
    isActive: section.isActive,
    acceptsHomework: section.acceptsHomework,
    weeklyProgressReport: section.weeklyProgressReport,
    studentCount: section._count?.enrollments ?? null,
    teacherIds: section.teachers?.map((t) => t.teacherId) ?? null,
  };
}

export function serializeTerm(term: Term) {
  return {
    id: term.id,
    name: term.name,
    startDate: term.startDate.toISOString(),
    endDate: term.endDate.toISOString(),
    isCurrent: term.isCurrent,
  };
}

export function serializeCode(code: GradeCode) {
  return {
    id: code.id,
    code: code.code,
    label: code.label,
    treatment: code.treatment,
    color: code.color,
    penaltyPercent: num(code.penaltyPercent),
    requiresApproval: code.requiresApproval,
    isSystem: code.isSystem,
    isActive: code.isActive,
    position: code.position,
  };
}

export function serializeCategory(category: Category & { _count?: { assignments: number } }) {
  return {
    id: category.id,
    gradebookId: category.gradebookId,
    name: category.name,
    weight: Number(category.weight),
    dropLowest: category.dropLowest,
    color: category.color,
    planRole: category.planRole,
    position: category.position,
    assignmentCount: category._count?.assignments ?? null,
  };
}

/// `withCode` puts the assignment's ID in: for a teacher's screen. Left off, `code` is null, so
/// something built for a family or a student cannot show an ID by forgetting to take it out.
export function serializeAssignment(
  assignment: Assignment & { _count?: { scores: number; homework?: number } },
  options: { withCode?: boolean } = {},
) {
  return {
    id: assignment.id,
    gradebookId: assignment.gradebookId,
    categoryId: assignment.categoryId,
    name: assignment.name,
    /// The assignment's ID, such as 2627_Alg2_5.1_Exercises. For teachers; a family's reports leave it out.
    code: options.withCode ? assignment.code : null,
    description: assignment.description,
    pointsPossible: Number(assignment.pointsPossible),
    weight: Number(assignment.weight),
    assignedOn: iso(assignment.assignedOn),
    dueOn: iso(assignment.dueOn),
    status: assignment.status,
    isExtraCredit: assignment.isExtraCredit,
    /// Handed in, not marked yet.
    isPending: assignment.pendingSince !== null,
    pendingSince: iso(assignment.pendingSince),
    position: assignment.position,
    copiedFromId: assignment.copiedFromId,
    /// Made by the lesson plan, which owns its name and dates.
    fromPlan: assignment.planKey !== null,
    /// The piece of plan work behind it, when the plan made it from homework (not a test).
    planWorkId: assignment.planKey?.startsWith("work:") ? assignment.planKey.slice(5) : null,
    scoreCount: assignment._count?.scores ?? null,
    homeworkCount: assignment._count?.homework ?? null,
  };
}

export function serializeGradebook(
  gradebook: Gradebook & {
    section?: CourseSection | null;
    term?: Term | null;
    _count?: { assignments: number; categories: number };
  },
) {
  return {
    id: gradebook.id,
    schoolId: gradebook.schoolId,
    sectionId: gradebook.sectionId,
    sectionName: gradebook.section?.name ?? null,
    termId: gradebook.termId,
    termName: gradebook.term?.name ?? null,
    name: gradebook.name,
    gradingMode: gradebook.gradingMode,
    scaleId: gradebook.scaleId,
    isTemplate: gradebook.isTemplate,
    isShared: gradebook.isShared,
    ownerId: gradebook.ownerId,
    publishGrades: gradebook.publishGrades,
    followsPlan: gradebook.followsPlan,
    copiedFromId: gradebook.copiedFromId,
    assignmentCount: gradebook._count?.assignments ?? null,
    categoryCount: gradebook._count?.categories ?? null,
    createdAt: gradebook.createdAt.toISOString(),
    updatedAt: gradebook.updatedAt.toISOString(),
  };
}

export function serializeScore(score: Score & { code?: GradeCode | null }) {
  return {
    id: score.id,
    assignmentId: score.assignmentId,
    studentId: score.studentId,
    points: num(score.points),
    codeId: score.codeId,
    code: score.code?.code ?? null,
    comment: score.comment,
    isLate: score.isLate,
    isPending: score.isPending,
    pendingSince: iso(score.pendingSince),
    updatedAt: score.updatedAt.toISOString(),
  };
}

export function serializeNotification(notification: Notification) {
  return {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    link: notification.link,
    readAt: iso(notification.readAt),
    createdAt: notification.createdAt.toISOString(),
  };
}
