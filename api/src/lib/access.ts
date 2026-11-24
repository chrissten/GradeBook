import type { Role } from "@prisma/client";
import { prisma } from "./prisma.js";
import { forbidden, notFound } from "./errors.js";

export interface Caller {
  id: string;
  schoolId: string;
  role: Role;
  studentId: string | null;
}

/* Four layers of account, and each one is a strictly smaller window on the
   school than the one above it:

     ADMIN    everything in their school
     TEACHER  the classes they are assigned to, plus templates they own or the
              school has shared
     PARENT   the students they are a guardian of, and only once a teacher has
              published
     STUDENT  their own classes, on the same published-only terms

   Every read path below decides which of those four windows applies; nothing
   outside it is reachable, and an unrecognised case falls through to a refusal
   rather than to a wider view. */

export const isAdmin = (caller: Caller) => caller.role === "ADMIN";

/// Admins and teachers: the people who work *on* the school rather than
/// receive from it. Family accounts never see the staff side of anything.
export const isStaff = (caller: Caller) => caller.role === "ADMIN" || caller.role === "TEACHER";

/// Whether the caller works *on* this class, rather than receiving from it: an administrator, or
/// one of the class's own teachers. It is a question about the class, not about the role. A
/// teacher who is also a parent is staff in the classes they teach and sees everything there,
/// drafts included; in every other class, where all they have is a child, they get the parent
/// view like any other parent.
export const worksOnSection = (caller: Caller, section: { teachers: { teacherId: string }[] }) =>
  isAdmin(caller) || (caller.role === "TEACHER" && section.teachers.some((t) => t.teacherId === caller.id));

/// A parent or a student login — read-only, published-only, and narrowed to a
/// named set of students.
export const isFamily = (caller: Caller) =>
  caller.role === "PARENT" || caller.role === "STUDENT";

export async function sectionIdsForTeacher(teacherId: string): Promise<string[]> {
  const rows = await prisma.sectionTeacher.findMany({
    where: { teacherId },
    select: { sectionId: true },
  });
  return rows.map((r) => r.sectionId);
}

/// The students this account may see *as a family member* — which is a different
/// question from what it may see as staff. A student login resolves to exactly
/// one: themselves. Everyone else resolves to the children they are a guardian
/// of, including a teacher whose own children are at the school: role says what
/// job somebody does, guardianship says whose parent they are, and plenty of
/// staff rooms are both.
///
/// Grade access is a separate flag from being listed as a guardian, so a
/// contact-only guardian gets an empty list rather than a partial view.
export async function studentIdsForFamily(caller: Caller): Promise<string[]> {
  if (caller.role === "STUDENT") return caller.studentId ? [caller.studentId] : [];

  const links = await prisma.guardianship.findMany({
    where: { guardianId: caller.id, canViewGrades: true },
    select: { studentId: true },
  });
  return links.map((l) => l.studentId);
}

/// Loads a gradebook the caller is entitled to, or throws. `write` demands a
/// teacher of the class (or an admin): families never write, and a teacher never
/// writes into someone else's class.
export async function requireGradebook(
  caller: Caller,
  gradebookId: string,
  opts: { write?: boolean } = {},
) {
  const gradebook = await prisma.gradebook.findFirst({
    where: { id: gradebookId, schoolId: caller.schoolId },
    include: { section: { include: { teachers: true } }, term: true },
  });

  if (!gradebook) throw notFound("Gradebook");
  if (isAdmin(caller)) return gradebook;

  if (caller.role === "TEACHER") {
    if (gradebook.isTemplate) {
      // A shared template belongs to the school: any teacher may read and copy
      // from it, but once it is shared only an admin may change it. An unshared
      // one is its author's working copy — theirs to edit, and not something a
      // colleague should even know exists.
      if (gradebook.isShared) {
        if (opts.write) throw forbidden("Only an administrator can edit a shared template");
        return gradebook;
      }
      if (gradebook.ownerId === caller.id) return gradebook;
      throw notFound("Gradebook");
    }
    const teaches = gradebook.section?.teachers.some((t) => t.teacherId === caller.id);
    if (!teaches) throw forbidden("You do not teach this class");
    return gradebook;
  }

  if (opts.write) throw forbidden("Families cannot change grades");

  // A family may read a gradebook only once the teacher has published it, and
  // only if one of their children — or, for a student login, they themselves —
  // is actually in the class.
  if (!gradebook.publishGrades) throw forbidden("Grades for this class are not published yet");

  const studentIds = await studentIdsForFamily(caller);
  if (studentIds.length === 0) throw forbidden("No students are linked to this account");

  const enrolled = await prisma.enrollment.count({
    where: { sectionId: gradebook.sectionId ?? "", studentId: { in: studentIds }, droppedOn: null },
  });
  if (enrolled === 0) {
    throw forbidden(
      caller.role === "STUDENT" ? "You are not in this class" : "No student of yours is in this class",
    );
  }

  return gradebook;
}

export async function requireSection(
  caller: Caller,
  sectionId: string,
  opts: { write?: boolean } = {},
) {
  const section = await prisma.courseSection.findFirst({
    where: { id: sectionId, schoolId: caller.schoolId },
    include: { teachers: true },
  });
  if (!section) throw notFound("Class");
  if (isAdmin(caller)) return section;

  const teaches = section.teachers.some((t) => t.teacherId === caller.id);
  if (caller.role === "TEACHER" && teaches) return section;

  if (opts.write) throw forbidden("You do not teach this class");

  const studentIds = await studentIdsForFamily(caller);
  const enrolled = await prisma.enrollment.count({
    where: { sectionId, studentId: { in: studentIds }, droppedOn: null },
  });
  if (enrolled === 0) throw forbidden("You do not have access to this class");
  return section;
}

/// Only admins manage the school itself — rosters, terms, codes, scales, accounts.
export function requireAdmin(caller: Caller) {
  if (!isAdmin(caller)) throw forbidden("Administrator access required");
}

/// The staff side of the app: gradebook entry, the pending queue, the directory.
/// A parent or student account is refused before any filtering is attempted.
export function requireStaff(caller: Caller) {
  if (!isStaff(caller)) throw forbidden("Staff access required");
}
