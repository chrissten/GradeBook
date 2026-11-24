import type { PlanDay } from "../api/types";

/// What kind of day it is, in the calendar's colours: on campus, at home, closed, a training day.
/// Shared by the teacher's plan page and the family's, so the two read the same.
export function typeChip(day: Pick<PlanDay, "type" | "name">) {
  switch (day.type) {
    case "CAMPUS":
      return <span className="chip cal-chip cal-campus">On campus</span>;
    case "HOMESCHOOL":
      return <span className="chip cal-chip cal-home">At home</span>;
    case "CLOSED":
      return <span className="chip cal-chip cal-closed">Closed{day.name ? `: ${day.name}` : ""}</span>;
    case "SPECIAL_EVENT":
      return <span className="chip cal-chip cal-event">{day.name ?? "Teacher training day"}</span>;
    default:
      return <span className="chip cal-chip cal-none">No school</span>;
  }
}

export const isLessonDay = (day: Pick<PlanDay, "type">) => day.type === "CAMPUS" || day.type === "HOMESCHOOL";
