import type { Prisma } from "@prisma/client";

/// The codes every school starts with. A school can rename them, recolour them,
/// change what they do to an average, or add its own — but these eight exist from
/// the first day, because a teacher needs somewhere to put "she was not here"
/// before anyone has opened the settings screen.
///
/// This is the school's own vocabulary (head of school, 2026-11-07), and it turns
/// on two questions: *was the student here?* and *does the work still owe us
/// something?*
///
///  - **ZERO** — worth nothing until the student fixes it: MWP, MWA, MUR, INC,
///    REDO. Hand the work in later and the teacher types the points on top of the
///    code; the mark then counts for what it earned, less the code's penalty.
///  - **EXCLUDED** — leaves the average alone: ABS, EX.
///  - **PENDING** — leaves the average alone *and* sits in the teacher's queue:
///    GP, because the teacher has the work and owes the student a grade.
///
/// MWP carries a late penalty (the student was on campus and had no excuse); MWA
/// does not, because the student was not. The percentage is the school's to set.
export const SYSTEM_GRADE_CODES: Prisma.GradeCodeCreateManyInput[] = [
  {
    schoolId: "",
    code: "MWP",
    label: "Missing work — present",
    treatment: "ZERO",
    color: "#dc2626",
    // 9/10 handed in late scores 8.1 at a 10% penalty.
    penaltyPercent: "10",
    isSystem: true,
    position: 1,
  },
  {
    schoolId: "",
    code: "MWA",
    label: "Missing work — absent",
    treatment: "ZERO",
    color: "#ea580c",
    isSystem: true,
    position: 2,
  },
  {
    schoolId: "",
    code: "MUR",
    label: "Make-up required",
    treatment: "ZERO",
    color: "#c026d3",
    isSystem: true,
    position: 3,
  },
  {
    schoolId: "",
    code: "INC",
    label: "Incomplete",
    treatment: "ZERO",
    color: "#0891b2",
    isSystem: true,
    position: 4,
  },
  {
    schoolId: "",
    code: "REDO",
    label: "Redo required",
    treatment: "ZERO",
    color: "#b45309",
    isSystem: true,
    position: 5,
  },
  {
    schoolId: "",
    code: "ABS",
    label: "Absent — no make-up",
    treatment: "EXCLUDED",
    color: "#f59e0b",
    isSystem: true,
    position: 6,
  },
  {
    schoolId: "",
    code: "GP",
    label: "Grade pending",
    treatment: "PENDING",
    color: "#7c3aed",
    isSystem: true,
    position: 7,
  },
  {
    schoolId: "",
    code: "EX",
    label: "Excused",
    treatment: "EXCLUDED",
    color: "#64748b",
    // "With admin approval": a teacher's EX is a request until an administrator
    // agrees. An administrator's EX takes effect straight away.
    requiresApproval: true,
    isSystem: true,
    position: 8,
  },
];

const STANDARD_BANDS: { letter: string; minPercent: string; gpaPoints: string }[] = [
  { letter: "A", minPercent: "93", gpaPoints: "4" },
  { letter: "A-", minPercent: "90", gpaPoints: "3.7" },
  { letter: "B+", minPercent: "87", gpaPoints: "3.3" },
  { letter: "B", minPercent: "83", gpaPoints: "3" },
  { letter: "B-", minPercent: "80", gpaPoints: "2.7" },
  { letter: "C+", minPercent: "77", gpaPoints: "2.3" },
  { letter: "C", minPercent: "73", gpaPoints: "2" },
  { letter: "C-", minPercent: "70", gpaPoints: "1.7" },
  { letter: "D+", minPercent: "67", gpaPoints: "1.3" },
  { letter: "D", minPercent: "63", gpaPoints: "1" },
  { letter: "D-", minPercent: "60", gpaPoints: "0.7" },
  { letter: "F", minPercent: "0", gpaPoints: "0" },
];

/// Gives a new school the grade codes and the grading scale it cannot work
/// without. Safe to re-run: everything here is keyed uniquely per school.
export async function seedSchoolDefaults(tx: Prisma.TransactionClient, schoolId: string) {
  await tx.gradeCode.createMany({
    data: SYSTEM_GRADE_CODES.map((code) => ({ ...code, schoolId })),
    skipDuplicates: true,
  });

  const existing = await tx.gradingScale.findFirst({ where: { schoolId, isDefault: true } });
  if (existing) return;

  await tx.gradingScale.create({
    data: {
      schoolId,
      name: "Standard A–F",
      isDefault: true,
      bands: { createMany: { data: STANDARD_BANDS } },
    },
  });
}
