import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import type { Role } from "@prisma/client";
import { canDeleteNote, canEditNote, canReadNote, canWriteNote, parseNoteDay } from "./notes.js";

const admin = { id: "admin-1", role: "ADMIN" as Role };
const teacherA = { id: "teacher-a", role: "TEACHER" as Role };
const teacherB = { id: "teacher-b", role: "TEACHER" as Role };
const parent = { id: "parent-1", role: "PARENT" as Role };
const student = { id: "student-1", role: "STUDENT" as Role };

const byTeacherA = { authorId: teacherA.id, authorRole: "TEACHER" as Role };
const byAdmin = { authorId: admin.id, authorRole: "ADMIN" as Role };

const closed = { teachersSeeTeacherNotes: false, teachersSeeAdminNotes: false };
const open = { teachersSeeTeacherNotes: true, teachersSeeAdminNotes: true };

test("an administrator reads every note, whoever wrote it and whatever the settings", () => {
  for (const settings of [closed, open]) {
    assert.ok(canReadNote(admin, byTeacherA, settings, false));
    assert.ok(canReadNote(admin, byAdmin, settings, false));
  }
});

test("a teacher always reads their own notes, even about a student who has left their class", () => {
  assert.ok(canReadNote(teacherA, byTeacherA, closed, false));
  assert.ok(canReadNote(teacherA, byTeacherA, closed, true));
});

test("by default a teacher cannot read another teacher's or an administrator's notes", () => {
  assert.equal(canReadNote(teacherB, byTeacherA, closed, true), false);
  assert.equal(canReadNote(teacherB, byAdmin, closed, true), false);
});

test("the two switches are independent", () => {
  const onlyTeachers = { teachersSeeTeacherNotes: true, teachersSeeAdminNotes: false };
  const onlyAdmin = { teachersSeeTeacherNotes: false, teachersSeeAdminNotes: true };
  assert.ok(canReadNote(teacherB, byTeacherA, onlyTeachers, true));
  assert.equal(canReadNote(teacherB, byAdmin, onlyTeachers, true), false);
  assert.ok(canReadNote(teacherB, byAdmin, onlyAdmin, true));
  assert.equal(canReadNote(teacherB, byTeacherA, onlyAdmin, true), false);
});

test("a switch widens a teacher's view only to students in their own classes", () => {
  assert.equal(canReadNote(teacherB, byTeacherA, open, false), false);
  assert.equal(canReadNote(teacherB, byAdmin, open, false), false);
});

test("a parent or a student can never read a note, however the school is set up", () => {
  for (const viewer of [parent, student]) {
    for (const note of [byTeacherA, byAdmin, { authorId: viewer.id, authorRole: viewer.role }]) {
      for (const settings of [closed, open]) {
        for (const teaches of [true, false]) {
          assert.equal(canReadNote(viewer, note, settings, teaches), false);
        }
      }
    }
  }
});

test("a note's author role is the role they had when they wrote it", () => {
  // A teacher who later became an administrator still wrote that note as a teacher.
  const wasTeacher = { authorId: "someone", authorRole: "TEACHER" as Role };
  assert.equal(canReadNote(teacherB, wasTeacher, { teachersSeeTeacherNotes: false, teachersSeeAdminNotes: true }, true), false);
});

test("an administrator may write about anyone; a teacher only about their own students; families never", () => {
  assert.ok(canWriteNote(admin, false));
  assert.ok(canWriteNote(teacherA, true));
  assert.equal(canWriteNote(teacherA, false), false);
  assert.equal(canWriteNote(parent, true), false);
  assert.equal(canWriteNote(student, true), false);
});

test("only the author edits a note; not even an administrator rewrites someone else's words", () => {
  assert.ok(canEditNote(teacherA, byTeacherA));
  assert.equal(canEditNote(admin, byTeacherA), false);
  assert.equal(canEditNote(teacherB, byTeacherA), false);
  assert.ok(canEditNote(admin, byAdmin));
});

test("the author or an administrator removes a note; no one else", () => {
  assert.ok(canDeleteNote(teacherA, byTeacherA));
  assert.ok(canDeleteNote(admin, byTeacherA));
  assert.equal(canDeleteNote(teacherB, byTeacherA), false);
  assert.equal(canDeleteNote(parent, { authorId: parent.id, authorRole: "PARENT" }), false);
});

test("a note's day is a real calendar day", () => {
  assert.equal(parseNoteDay("2026-11-09")?.toISOString(), "2026-11-09T00:00:00.000Z");
  for (const bad of ["", "2026-02-30", "11/09/2026", "yesterday"]) assert.equal(parseNoteDay(bad), null);
});

/* Notes must never leak into anything a family sees, a report, a transcript or a sign-on
   claim. Rather than trust that nobody ever adds a join in the wrong place, this fails if
   any source file other than the two that own notes mentions the model. */
test("only the notes code touches the notes tables", () => {
  const root = join(import.meta.dirname, "..");
  const allowed = new Set(["lib/notes.ts", "lib/notes.test.ts", "routes/notes.ts"].map((p) => p.split("/").join(sep)));
  const offenders: string[] = [];

  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".ts") && !allowed.has(relative(root, full))) {
        if (/studentNote|StudentNote/.test(readFileSync(full, "utf8"))) offenders.push(relative(root, full));
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, [], "these files read or write student notes");
});
