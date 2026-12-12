import { z } from "zod";

/// The shapes more than one route answers with. Declared once so the OpenAPI
/// document and the web client cannot drift apart from each other.

export const studentSchema = z.object({
  id: z.string(),
  studentNumber: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  preferredName: z.string().nullable(),
  displayName: z.string(),
  gradeLevel: z.string().nullable(),
  isActive: z.boolean(),
});

export const categorySchema = z.object({
  id: z.string(),
  gradebookId: z.string(),
  name: z.string(),
  weight: z.number(),
  dropLowest: z.number(),
  color: z.string(),
  position: z.number(),
  assignmentCount: z.number().nullable(),
});

export const assignmentSchema = z.object({
  id: z.string(),
  gradebookId: z.string(),
  categoryId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  pointsPossible: z.number(),
  weight: z.number(),
  assignedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  isExtraCredit: z.boolean(),
  /// Handed in and waiting to be marked.
  isPending: z.boolean(),
  pendingSince: z.string().nullable(),
  position: z.number(),
  copiedFromId: z.string().nullable(),
  /// Made by the lesson plan, which owns its name and dates.
  fromPlan: z.boolean(),
  planWorkId: z.string().nullable(),
  /// The assignment's ID, such as 2627_Alg2_5.1_Exercises. Null on anything built for a family.
  code: z.string().nullable(),
  scoreCount: z.number().nullable(),
  /// Homework handed in through the dropbox for this assignment and not yet ticked
  /// off as completed. Null where it was not counted.
  homeworkCount: z.number().nullable(),
});

export const scoreSchema = z.object({
  id: z.string(),
  assignmentId: z.string(),
  studentId: z.string(),
  points: z.number().nullable(),
  codeId: z.string().nullable(),
  code: z.string().nullable(),
  comment: z.string().nullable(),
  isLate: z.boolean(),
  isPending: z.boolean(),
  pendingSince: z.string().nullable(),
  updatedAt: z.string(),
});

export const gradeSchema = z.object({
  /// Can exceed 100: extra credit is meant to show.
  percent: z.number().nullable(),
  letter: z.string().nullable(),
  categories: z.array(
    z.object({
      categoryId: z.string(),
      name: z.string(),
      weight: z.number(),
      percent: z.number().nullable(),
      earned: z.number(),
      possible: z.number(),
      counted: z.number(),
      droppedAssignmentIds: z.array(z.string()),
    }),
  ),
  pending: z.number(),
  missing: z.number(),
  ungraded: z.number(),
});

export const codeSchema = z.object({
  id: z.string(),
  code: z.string(),
  label: z.string(),
  treatment: z.enum(["ZERO", "EXCLUDED", "PENDING"]),
  color: z.string(),
  penaltyPercent: z.number().nullable(),
  /// Only an administrator can apply it; a teacher choosing it files a request.
  requiresApproval: z.boolean(),
  isSystem: z.boolean(),
  isActive: z.boolean(),
  position: z.number(),
});

export const gridSchema = z.object({
  categories: z.array(categorySchema),
  assignments: z.array(assignmentSchema),
  /// Excuses a teacher has asked for that an administrator has not decided yet,
  /// so the cell can say so. Empty for a family.
  excuseRequests: z.array(
    z.object({
      id: z.string(),
      assignmentId: z.string(),
      studentId: z.string(),
      code: z.string(),
      reason: z.string().nullable(),
    }),
  ),
  /// What each student has handed in for each assignment (dropbox, or filed by a teacher), so a
  /// cell can show work that is in but not marked: a cell with no mark, or one whose mark is older
  /// than the latest hand-in. Empty for a family.
  handIns: z.array(
    z.object({
      assignmentId: z.string(),
      studentId: z.string(),
      count: z.number(),
      lastHandedInAt: z.string(),
      /// The latest one not ticked Completed on the Homework screen, if any.
      lastOpenHandedInAt: z.string().nullable(),
      /// The hand-ins themselves, newest first, and how many files they hold between them, so
      /// the cell can open the work: the file itself when there is just one, else the list.
      submissionIds: z.array(z.string()),
      fileCount: z.number(),
    }),
  ),
  rows: z.array(
    z.object({
      student: studentSchema,
      scores: z.array(scoreSchema),
      grade: gradeSchema,
    }),
  ),
});
