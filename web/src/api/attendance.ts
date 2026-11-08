import type { AttendanceStatus } from "./types";

/// The school's five attendance codes, in the order they appear on the roll.
export const ATTENDANCE_OPTIONS: { status: AttendanceStatus; code: string; label: string }[] = [
  { status: "PRESENT", code: "P", label: "Present" },
  { status: "TARDY", code: "T", label: "Tardy" },
  { status: "ABSENT", code: "A", label: "Absent" },
  { status: "MIDDAY_ARRIVAL", code: "MDA", label: "Midday arrival" },
  { status: "MIDDAY_DEPARTURE", code: "MDD", label: "Midday departure" },
];
