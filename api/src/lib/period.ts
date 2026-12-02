import { prisma } from "./prisma.js";
import { formatDay } from "./attendance.js";

/// A stretch of the school year, as whole days, both ends included. A class is one gradebook for
/// the whole year; a week, a quarter or a semester is a view of it, picked by due date.
export interface Period {
  /// YYYY-MM-DD.
  from: string;
  to: string;
}

export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/// A period from two optional query-string days. Both or neither: half a range means nothing.
export function periodFrom(from?: string, to?: string): Period | undefined {
  if (!from || !to) return undefined;
  return from <= to ? { from, to } : { from: to, to: from };
}

/// The dates a due-date test needs, for Prisma.
export const periodDates = (period: Period) => ({
  gte: new Date(`${period.from}T00:00:00.000Z`),
  lte: new Date(`${period.to}T00:00:00.000Z`),
});

/// A term's own dates as a period.
export async function termPeriod(termId: string | undefined): Promise<Period | undefined> {
  if (!termId) return undefined;
  const term = await prisma.term.findUnique({ where: { id: termId } });
  return term ? { from: formatDay(term.startDate), to: formatDay(term.endDate) } : undefined;
}

/// A gradebook filter for "this term": the gradebooks tied to the term, and the year-long ones
/// (no term), which cover every term and are narrowed by due date instead.
export const termWhere = (termId: string | undefined) => (termId ? { OR: [{ termId }, { termId: null }] } : {});

/// The period to narrow a gradebook to: only a year-long gradebook is ever narrowed, because one
/// tied to a term already holds just that term's work.
export const periodForBook = (gradebook: { termId: string | null }, period: Period | undefined) =>
  gradebook.termId ? undefined : period;
