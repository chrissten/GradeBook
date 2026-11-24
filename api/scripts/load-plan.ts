/* Loads a lesson plan, as JSON from scripts/plans/extract_plan.py, into one class.

     npx tsx scripts/load-plan.ts plan.json --class "Introductory Physics"            (a dry run)
     npx tsx scripts/load-plan.ts plan.json --class "Introductory Physics" --write    (does it)

   A one-off bridge for the plans the school already has in Word, not a product feature. It
   changes nothing without --write, and with --write it replaces each day it names (so running
   it twice leaves the same plan, and anything typed into those days in the editor is
   overwritten). Days it does not name are left alone.

   It uses whatever DATABASE_URL points at, and a local .env can point at the real school's
   database, so it says which one it is talking to and refuses to write to one that is not on
   this machine unless you also pass --allow-remote. */

import { readFileSync } from "node:fs";
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { calendarDays } from "../src/lib/calendarDb.js";
import { isLessonDay } from "../src/lib/calendar.js";
import { cleanItems, itemSize, problemListWarnings, type ItemInput } from "../src/lib/plans.js";
import { formatDay } from "../src/lib/attendance.js";
import { savePlanDay, whyNoPlan } from "../src/lib/planDb.js";
import { syncPlanGradebooks } from "../src/lib/planGradebook.js";

interface PlanFile {
  layout: string;
  source: string;
  days: {
    /// A calendar date, or a school week and weekday (1 = Monday) to find the date from.
    date?: string;
    week?: number;
    weekday?: number;
    noClass: string | null;
    items: (ItemInput & { _expected?: number | null; _matched?: boolean })[];
  }[];
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const file = args.find((a) => !a.startsWith("--") && a !== option("--class"));
const className = option("--class");
const write = flag("--write");

if (!file || !className) {
  console.error('Usage: tsx scripts/load-plan.ts <plan.json> --class "<class name>" [--write] [--allow-remote]');
  process.exit(2);
}

const url = new URL(process.env.DATABASE_URL ?? "postgresql://unset");
const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
console.log(`Database: ${url.hostname}:${url.port || "5432"}${url.pathname}  (${local ? "this machine" : "NOT this machine"})`);
if (write && !local && !flag("--allow-remote")) {
  console.error("Refusing to write to a database that is not on this machine. Pass --allow-remote if you mean it.");
  process.exit(2);
}

const plan = JSON.parse(readFileSync(file, "utf8")) as PlanFile;

const sections = await prisma.courseSection.findMany({
  where: { name: { contains: className, mode: "insensitive" } },
  select: { id: true, name: true, schoolId: true },
});
if (sections.length !== 1) {
  console.error(
    sections.length === 0
      ? `No class is named like "${className}".`
      : `More than one class matches "${className}": ${sections.map((s) => s.name).join("; ")}. Be more specific.`,
  );
  process.exit(1);
}
const section = sections[0]!;
console.log(`Class:    ${section.name}`);
console.log(`Plan:     ${plan.source} (${plan.layout}, ${plan.days.length} days)\n`);

// --- dates: a week and weekday become a date through the school calendar -----------------
const years = await prisma.schoolYear.findMany({ where: { schoolId: section.schoolId }, orderBy: { firstDay: "asc" } });
if (years.length === 0) {
  console.error("The school has no calendar yet. Enter the school year first.");
  process.exit(1);
}
const from = formatDay(years[0]!.firstDay);
const to = formatDay(years[years.length - 1]!.lastDay);
const calendar = await calendarDays(section.schoolId, from, to);
const byWeek = new Map(calendar.filter((d) => d.week && d.weekday >= 1 && d.weekday <= 5).map((d) => [`${d.week}:${d.weekday}`, d.date]));
const typeOf = new Map(calendar.map((d) => [d.date, d]));

const problems: string[] = [];
const days: { date: string; noClass: string | null; items: ItemInput[]; raw: PlanFile["days"][number]["items"] }[] = [];
for (const day of plan.days) {
  const date = day.date ?? byWeek.get(`${day.week}:${day.weekday}`);
  const label = day.date ?? `week ${day.week}, weekday ${day.weekday}`;
  if (!date) {
    problems.push(`${label}: no such lesson day on the calendar`);
    continue;
  }
  const info = typeOf.get(date);
  const reason = info ? whyNoPlan(info) : "outside the school year";
  if (reason) {
    problems.push(`${date}: ${reason}; its ${day.items.length} lines are skipped`);
    continue;
  }
  try {
    cleanItems(day.items);
  } catch (error) {
    problems.push(`${date}: ${(error as Error).message}`);
    continue;
  }
  days.push({ date, noClass: day.noClass, items: day.items, raw: day.items });
}
days.sort((a, b) => a.date.localeCompare(b.date));

// --- does what the plan adds up to agree with what the document says? ---------------------
const scopesByWork = new Map<string, (string | null)[]>();
for (const day of days) {
  for (const item of day.items) {
    if (item.kind === "WORK" && item.work) {
      scopesByWork.set(item.work, [...(scopesByWork.get(item.work) ?? []), item.scope ?? null]);
    }
  }
}
const mismatches: string[] = [];
const warnings: string[] = [];
let lines = 0;
for (const day of days) {
  for (const item of day.raw) {
    lines++;
    for (const w of item.scope ? problemListWarnings(item.scope) : []) {
      warnings.push(`${day.date} ${item.work ?? ""}: ${w}`);
    }
    if ((item.kind === "CHECK" || item.kind === "DUE") && item._expected) {
      const size = itemSize({ kind: item.kind, scope: item.scope ?? null }, scopesByWork.get(item.work ?? "") ?? []);
      if (size.count !== item._expected) {
        mismatches.push(
          `${day.date} ${item.kind} "${item.work}": the document says ${item._expected}, the plan adds up to ${size.count ?? "no count"}`,
        );
      }
    }
  }
}

console.log(`${days.length} lesson days, ${lines} lines ready.`);
if (problems.length) {
  console.log(`\nSkipped (${problems.length}):`);
  for (const p of problems) console.log(`  - ${p}`);
}
if (warnings.length) {
  console.log(`\nWorth a second look in a problem list (${warnings.length}):`);
  for (const w of warnings) console.log(`  - ${w}`);
}
if (mismatches.length) {
  console.log(`\nCounts that do not agree with the document (${mismatches.length}):`);
  for (const m of mismatches) console.log(`  - ${m}`);
}

if (!write) {
  console.log("\nDry run: nothing was written. Add --write to load it.");
  await prisma.$disconnect();
  process.exit(0);
}

for (const day of days) {
  await prisma.$transaction((tx) =>
    savePlanDay(tx, section.schoolId, section.id, day.date, { noClass: day.noClass, items: day.items }),
  );
}
const works = await prisma.planWork.count({ where: { sectionId: section.id } });
const stored = await prisma.planDay.count({ where: { sectionId: section.id } });
console.log(`\nWritten. ${section.name} now has ${stored} planned days and ${works} pieces of work.`);
const synced = await syncPlanGradebooks(section.id);
if (synced.created || synced.updated || synced.removed || synced.kept) {
  console.log(
    `Gradebook brought into line with the plan: ${synced.created} added, ${synced.updated} updated, ${synced.removed} removed, ${synced.kept} kept.`,
  );
}
await prisma.$disconnect();
