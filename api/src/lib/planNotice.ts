import { addDays, weekStart } from "./calendar.js";

/* The pure half of telling families about plan changes: deciding what changed and how to put it.
   (The part that reads and writes the database is in planAlerts.ts.) */

/// The dates whose fingerprint differs between two snapshots: edited, added or cleared.
export function changedDates(before: Map<string, string>, after: Map<string, string>): string[] {
  const dates = new Set([...before.keys(), ...after.keys()]);
  return [...dates].filter((d) => before.get(d) !== after.get(d)).sort();
}

// --- What one notice says

export interface PendingChange {
  kind: "PUBLISHED" | "CHANGED";
  /// YYYY-MM-DD: a lesson day, or for PUBLISHED the Sunday the week starts on.
  date: string;
}

export interface Settled {
  /// Sundays of weeks that families can now read for the first time.
  weeks: string[];
  /// Lesson days of weeks they already could read, edited since.
  days: string[];
}

/// Boils a class's recorded changes down to what is still true and worth saying: a week that was
/// withdrawn since is dropped; a changed day in a week that is being announced as new is covered
/// by that announcement; repeats collapse.
export function settle(changes: PendingChange[], published: Set<string>): Settled {
  const weeks = [...new Set(changes.filter((c) => c.kind === "PUBLISHED").map((c) => c.date))]
    .filter((w) => published.has(w))
    .sort();
  const announced = new Set(weeks);
  const days = [
    ...new Set(
      changes
        .filter((c) => c.kind === "CHANGED")
        .map((c) => c.date)
        .filter((d) => published.has(weekStart(d)) && !announced.has(weekStart(d))),
    ),
  ].sort();
  return { weeks, days };
}

const short = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

const list = (items: string[], most = 4) =>
  items.length <= most ? items.join(", ") : `${items.slice(0, most).join(", ")} and ${items.length - most} more`;

/// "Published: the weeks of Dec 7 and Dec 14. Changed: Tue, Dec 8; Thu, Dec 10."
export function describe(settled: Settled): string {
  const parts: string[] = [];
  if (settled.weeks.length > 0) {
    const names = settled.weeks.map((w) => `the week of ${short(addDays(w, 1)).replace(/^\w+, /, "")}`);
    parts.push(`Newly published: ${list(names, 3)}.`);
  }
  if (settled.days.length > 0) parts.push(`Changed: ${list(settled.days.map(short))}.`);
  return parts.join(" ");
}

export function verb(settled: Settled): string {
  if (settled.weeks.length > 0 && settled.days.length > 0) return "published and updated";
  return settled.weeks.length > 0 ? "published" : "updated";
}

