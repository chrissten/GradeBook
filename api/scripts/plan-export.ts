/* Writes a class's plan, from a database, as a lesson plan file on standard output.

     npx tsx scripts/plan-export.ts --class "Algebra II" > algebra-ii.fall.plan.json
     npx tsx scripts/plan-export.ts --class "Algebra II" --from 2026-08-18 --to 2026-12-18

   The site's "Download plan file" does the same for one class from the browser; this is for a
   shell, and for the container the site runs in (`railway ssh`). Read-only. Messages go to
   standard error so the file on standard output stays clean. */

import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { formatDay } from "../src/lib/attendance.js";
import { loadPlan } from "../src/lib/planDb.js";
import { buildPlanFile } from "../src/lib/planFile.js";

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const className = option("--class");
if (!className) {
  console.error('Usage: tsx scripts/plan-export.ts --class "<class name>" [--from YYYY-MM-DD] [--to YYYY-MM-DD]');
  process.exit(2);
}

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
const years = await prisma.schoolYear.findMany({ where: { schoolId: section.schoolId }, orderBy: { firstDay: "asc" } });
if (years.length === 0) {
  console.error("The school has no calendar yet.");
  process.exit(1);
}
const from = option("--from") ?? formatDay(years[0]!.firstDay);
const to = option("--to") ?? formatDay(years[years.length - 1]!.lastDay);

const [days, teachers] = await Promise.all([
  loadPlan(section.schoolId, section.id, from, to),
  prisma.sectionTeacher.findMany({
    where: { sectionId: section.id },
    include: { teacher: { select: { firstName: true, lastName: true } } },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  }),
]);
const file = buildPlanFile(days, {
  className: section.name,
  teacher: teachers.map((t) => `${t.teacher.firstName} ${t.teacher.lastName}`).join(", ") || undefined,
  schoolYear: years.find((y) => formatDay(y.firstDay) <= to && formatDay(y.lastDay) >= from)?.name,
});
console.error(`${section.name}: ${file.days.length} lesson days with something planned, ${from} to ${to}`);
process.stdout.write(JSON.stringify(file, null, 2) + "\n");
await prisma.$disconnect();
