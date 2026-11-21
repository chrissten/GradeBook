import type { PlanItem, PlanItemKind } from "./types";

export interface KindInfo {
  label: string;
  /// Where it belongs, so the editor offers the likely ones first.
  group: "Class day" | "At home" | "Other";
}

/// The kinds of line in a plan, in the words the school's plans use.
export const KINDS: Record<PlanItemKind, KindInfo> = {
  TOPIC: { label: "Class", group: "Class day" },
  ACTIVITY: { label: "Activity", group: "Class day" },
  TEST: { label: "Test", group: "Class day" },
  CHECK: { label: "Independent work check", group: "Class day" },
  DUE: { label: "Due", group: "Class day" },
  READ: { label: "Read", group: "At home" },
  REVIEW: { label: "Review / study", group: "At home" },
  WRITE: { label: "Write", group: "At home" },
  PREPARE: { label: "Prepare", group: "At home" },
  WORK: { label: "Complete", group: "At home" },
  NOTE: { label: "Note", group: "Other" },
};

export const KIND_ORDER = Object.keys(KINDS) as PlanItemKind[];

/// The kinds that name a piece of work, found by its title.
export const isWorkKind = (kind: PlanItemKind) => kind === "WORK" || kind === "CHECK" || kind === "DUE";

/// "(22 exercises)", "(1 exercise)", or nothing when the problems are not numbers.
export const countText = (count: number | null) =>
  count === null ? "" : `${count} ${count === 1 ? "exercise" : "exercises"}`;

/// A line as the plan reads it: what it is, then what it is about.
export function itemTitle(item: PlanItem): string {
  return isWorkKind(item.kind) ? (item.work?.title ?? "") : item.text;
}

/// The day a calendar date belongs to, as text. Days stay text (YYYY-MM-DD) so no
/// timezone can move one.
export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/// The Sunday that starts the week `day` is in.
export function weekStart(day: string): string {
  return addDays(day, -new Date(`${day}T00:00:00.000Z`).getUTCDay());
}
