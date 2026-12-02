import { addDays, weekStart } from "./plans";
import { today } from "./calendar";
import type { Term } from "./types";

/// A class runs for the whole year. A week, a quarter or a semester is a way of looking at part
/// of it, picked by date, so the gradebook and the lesson plan share one choice.
export type PeriodScope = "week" | "quarter" | "semester" | "year";

export interface PeriodChoice {
  scope: PeriodScope;
  /// For a quarter or a semester: which term. Empty means the one that holds today (or the nearest).
  termId?: string;
  /// For a week: any day in it. Empty means this week.
  day?: string;
}

/// What a choice comes to: the days it covers (both ends included) and what to call it. `from`
/// and `to` are empty for the whole year, which is "everything", dated or not.
export interface Period {
  scope: PeriodScope;
  from: string | null;
  to: string | null;
  label: string;
  term: Term | null;
}

const dayOf = (iso: string) => iso.slice(0, 10);

/// A term is a quarter or a semester by what it is called, else by how long it runs.
export function termKind(term: Term): "quarter" | "semester" {
  if (/quarter|\bq[1-4]\b/i.test(term.name)) return "quarter";
  if (/semester|\bs[12]\b|half/i.test(term.name)) return "semester";
  const days = (Date.parse(term.endDate) - Date.parse(term.startDate)) / 86_400_000;
  return days <= 100 ? "quarter" : "semester";
}

export function termsOf(terms: Term[], scope: "quarter" | "semester"): Term[] {
  return terms.filter((t) => termKind(t) === scope).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/// The term that holds today, else the next one to start, else the last one.
function nearest(list: Term[], day: string): Term | null {
  if (list.length === 0) return null;
  return (
    list.find((t) => dayOf(t.startDate) <= day && day <= dayOf(t.endDate)) ??
    list.find((t) => dayOf(t.startDate) > day) ??
    list[list.length - 1]!
  );
}

const fmt = (day: string) =>
  new Date(`${day}T00:00:00.000Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export function resolvePeriod(choice: PeriodChoice, terms: Term[]): Period {
  if (choice.scope === "week") {
    const start = weekStart(choice.day ?? today());
    return {
      scope: "week",
      from: start,
      to: addDays(start, 6),
      label: `Week of ${fmt(addDays(start, 1))} – ${fmt(addDays(start, 5))}`,
      term: null,
    };
  }
  if (choice.scope === "quarter" || choice.scope === "semester") {
    const list = termsOf(terms, choice.scope);
    const term = list.find((t) => t.id === choice.termId) ?? nearest(list, today());
    if (term) {
      return { scope: choice.scope, from: dayOf(term.startDate), to: dayOf(term.endDate), label: term.name, term };
    }
    // No term of that kind set up yet: fall back to the whole year rather than show nothing.
  }
  return { scope: "year", from: null, to: null, label: "The whole year", term: null };
}

/// `?from=…&to=…` for a period, or nothing for the whole year.
export const periodQuery = (period: Period) => (period.from && period.to ? `from=${period.from}&to=${period.to}` : "");

/// The first and last day of the school year (July to June) that holds `day`.
export function schoolYearBounds(day: string): { from: string; to: string } {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const startYear = month >= 7 ? year : year - 1;
  return { from: `${startYear}-07-01`, to: `${startYear + 1}-06-30` };
}

/// The days a lesson plan shows for a period: the period itself, or for the whole year the span of
/// the terms when they are set up, else the school year.
export function planRange(period: Period, terms: Term[]): { from: string; to: string } {
  if (period.from && period.to) return { from: period.from, to: period.to };
  if (terms.length > 0) {
    const starts = terms.map((t) => dayOf(t.startDate)).sort();
    const ends = terms.map((t) => dayOf(t.endDate)).sort();
    return { from: starts[0]!, to: ends[ends.length - 1]! };
  }
  return schoolYearBounds(today());
}

/// Is a day inside a period? A missing day is outside every period but the whole year.
export function inPeriod(day: string | null | undefined, period: Period): boolean {
  if (!period.from || !period.to) return true;
  if (!day) return false;
  const d = dayOf(day);
  return d >= period.from && d <= period.to;
}
