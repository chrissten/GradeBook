import { prisma } from "./prisma.js";
import { formatDay } from "./attendance.js";
import { badRequest } from "./errors.js";
import { calendarDays } from "./calendarDb.js";
import { savePlanDay } from "./planDb.js";
import { checkPlanFile, type PlanFile, type PlanReport } from "./planFile.js";
import { publishedWeekStarts } from "./planPublication.js";
import { weekStart } from "./calendar.js";

export interface ImportResult extends PlanReport {
  /// True when the days were written; false for a preview.
  written: boolean;
  /// How many of the days are in weeks families can already see: loading changes what they read.
  publishedDays: number;
  /// After a write: how many days and pieces of work the class has in all.
  plannedDays: number | null;
  works: number | null;
}

/// Loads a plan file into a class, or previews what that would do. It replaces each day the file
/// names (anything already on those days is overwritten) and leaves every other day alone. The
/// days are written together or not at all. Whoever calls it has already checked the caller may
/// change the class's plan.
export async function importPlanFile(
  schoolId: string,
  sectionId: string,
  file: PlanFile,
  write: boolean,
): Promise<ImportResult> {
  const years = await prisma.schoolYear.findMany({ where: { schoolId }, orderBy: { firstDay: "asc" } });
  if (years.length === 0) throw badRequest("The school has no calendar yet. Enter the school year first.");
  const calendar = await calendarDays(
    schoolId,
    formatDay(years[0]!.firstDay),
    formatDay(years[years.length - 1]!.lastDay),
  );

  const report = checkPlanFile(file, calendar);
  const first = report.days[0]?.date;
  const last = report.days[report.days.length - 1]?.date;
  const published = first && last ? await publishedWeekStarts(sectionId, first, last) : new Set<string>();
  const publishedDays = report.days.filter((d) => published.has(weekStart(d.date))).length;
  if (!write) return { ...report, written: false, publishedDays, plannedDays: null, works: null };

  await prisma.$transaction(
    async (tx) => {
      for (const day of report.days) {
        await savePlanDay(tx, schoolId, sectionId, day.date, { noClass: day.noClass, items: day.items });
      }
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  const [plannedDays, works] = await Promise.all([
    prisma.planDay.count({ where: { sectionId } }),
    prisma.planWork.count({ where: { sectionId } }),
  ]);
  return { ...report, written: true, publishedDays, plannedDays, works };
}
