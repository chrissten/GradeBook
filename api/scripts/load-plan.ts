/* Loads a lesson plan file into one class.

     npx tsx scripts/load-plan.ts plan.json --class "Introductory Physics"            (a dry run)
     npx tsx scripts/load-plan.ts plan.json --class "Introductory Physics" --write    (does it)

   The file is the plan file format (docs/plan-format/), which is also what the site exports and
   what scripts/plans/extract_plan.py writes from the plans in Word and Excel. The same loading is
   on the site (the plan page's "Import plan file"); this is for a shell, and for a database that
   is not the one the site is running on. It changes nothing without --write, and with --write it
   replaces each day the file names (so running it twice leaves the same plan, and anything typed
   into those days in the editor is overwritten). Days it does not name are left alone.

   It uses whatever DATABASE_URL points at, and a local .env can point at the real school's
   database, so it says which one it is talking to and refuses to write to one that is not on
   this machine unless you also pass --allow-remote. */

import { readFileSync } from "node:fs";
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { importPlanFile } from "../src/lib/planImport.js";
import { parsePlanFile } from "../src/lib/planFile.js";
import { syncPlanGradebooks } from "../src/lib/planGradebook.js";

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

const parsed = parsePlanFile(JSON.parse(readFileSync(file, "utf8")));
if (!parsed.file) {
  console.error("That is not a lesson plan file:");
  for (const e of parsed.errors) console.error(`  - ${e}`);
  process.exit(1);
}
const plan = parsed.file;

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
console.log(`Plan:     ${plan.source ?? file} (${plan.days.length} days)\n`);

const result = await importPlanFile(section.schoolId, section.id, plan, write);

console.log(`${result.days.length} lesson days, ${result.lines} lines ready.`);
const list = (title: string, items: string[]) => {
  if (items.length) {
    console.log(`\n${title} (${items.length}):`);
    for (const item of items) console.log(`  - ${item}`);
  }
};
list("Skipped", result.skipped);
list("Worth a second look in a problem list", result.warnings);
list("Counts that do not agree with the document", result.mismatches);
list("Worth knowing", result.observations);

if (!result.written) {
  console.log("\nDry run: nothing was written. Add --write to load it.");
  await prisma.$disconnect();
  process.exit(0);
}

console.log(`\nWritten. ${section.name} now has ${result.plannedDays} planned days and ${result.works} pieces of work.`);
const synced = await syncPlanGradebooks(section.id);
if (synced.created || synced.updated || synced.removed || synced.kept) {
  console.log(
    `Gradebook brought into line with the plan: ${synced.created} added, ${synced.updated} updated, ${synced.removed} removed, ${synced.kept} kept.`,
  );
}
await prisma.$disconnect();
