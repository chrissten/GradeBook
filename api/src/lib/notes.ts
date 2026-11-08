import type { Role } from "@prisma/client";
import { prisma } from "./prisma.js";
import { sectionIdsForTeacher } from "./access.js";

/* Notes about a student: who may write one, who may read one, who may change one.

   The rules live here as plain functions so they can be tested without a database, and so
   there is exactly one place that decides. They are deliberately narrower than the rest
   of the app:

     - a note is private to the person who wrote it
     - an administrator reads every note in the school
     - a teacher reads other people's notes only when an administrator has switched that on
       for the school, and only about students in the teacher's own classes
     - a student or a parent can never read a note, whatever else they can see: there is no
       branch below that lets a family role through */

export interface Viewer {
  id: string;
  role: Role;
}

export interface NoteVisibility {
  /// A teacher's notes are readable by the other teachers of the student.
  teachersSeeTeacherNotes: boolean;
  /// An administrator's notes are readable by the teachers of the student.
  teachersSeeAdminNotes: boolean;
}

export interface NoteFacts {
  authorId: string;
  /// The author's role when they wrote it.
  authorRole: Role;
}

export function canReadNote(
  viewer: Viewer,
  note: NoteFacts,
  settings: NoteVisibility,
  teachesStudent: boolean,
): boolean {
  if (viewer.role === "ADMIN") return true;
  if (viewer.role !== "TEACHER") return false;
  if (note.authorId === viewer.id) return true;
  if (!teachesStudent) return false;
  if (note.authorRole === "ADMIN") return settings.teachersSeeAdminNotes;
  if (note.authorRole === "TEACHER") return settings.teachersSeeTeacherNotes;
  return false;
}

/// Writing needs a working relationship with the child: an administrator may write about
/// anyone in the school, a teacher only about a student currently in one of their classes.
export function canWriteNote(viewer: Viewer, teachesStudent: boolean): boolean {
  if (viewer.role === "ADMIN") return true;
  return viewer.role === "TEACHER" && teachesStudent;
}

/// Only the author changes the words of a note, so a note can't be rewritten under the
/// name of the person who wrote it.
export function canEditNote(viewer: Viewer, note: NoteFacts): boolean {
  return (viewer.role === "ADMIN" || viewer.role === "TEACHER") && note.authorId === viewer.id;
}

/// An author may remove their own note. An administrator may remove any (the removal and
/// the text are kept in the history).
export function canDeleteNote(viewer: Viewer, note: NoteFacts): boolean {
  if (viewer.role === "ADMIN") return true;
  return viewer.role === "TEACHER" && note.authorId === viewer.id;
}

/// Whether this teacher has the student in a class right now.
export async function teachesStudent(teacherId: string, studentId: string): Promise<boolean> {
  const sectionIds = await sectionIdsForTeacher(teacherId);
  if (sectionIds.length === 0) return false;
  const found = await prisma.enrollment.findFirst({
    where: { studentId, sectionId: { in: sectionIds }, droppedOn: null },
    select: { id: true },
  });
  return found !== null;
}

export const NOTE_KIND_LABELS = {
  NOTE: "Note",
  STUDENT_CONVERSATION: "Talked with the student",
  PARENT_CONVERSATION: "Talked with a parent",
  OTHER_CONVERSATION: "Other conversation",
} as const;

/// A calendar day as YYYY-MM-DD, stored as that day at midnight UTC.
export function parseNoteDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? null : date;
}
