/* Checks a lesson plan file without touching any database.

     npm run plan:check -- planning/examples/algebra-ii.fall.plan.json
     npm run plan:check -- file.plan.json --strict      (exit 1 on anything worth a look)

   It reads the file (docs/plan-format/), lays it against the school's printed 2026-27 calendar,
   and says what loading it would do: which days it fills, which it cannot (a closure, a week
   that is not on the calendar), problem lists worth a second look, counts that disagree with
   the document they came from, and work that is never checked or never assigned. */

import { readFileSync } from "node:fs";
import { daysBetween } from "../src/lib/calendar.js";
import { DIA_2026_27 } from "../src/lib/diaCalendar.js";
import { checkPlanFile, parsePlanFile } from "../src/lib/planFile.js";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const path = args.find((a) => !a.startsWith("--"));
if (!path) {
  console.error("Usage: npm run plan:check -- <file.plan.json> [--strict]");
  process.exit(2);
}

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(path, "utf8"));
} catch (error) {
  console.error(`Cannot read ${path} as JSON: ${(error as Error).message}`);
  process.exit(1);
}

const parsed = parsePlanFile(raw);
if (!parsed.file) {
  console.error(`${path} is not a lesson plan file:`);
  for (const e of parsed.errors) console.error(`  - ${e}`);
  process.exit(1);
}

const file = parsed.file;
const report = checkPlanFile(file, daysBetween(DIA_2026_27, DIA_2026_27.firstDay, DIA_2026_27.lastDay));

const kinds = new Map<string, number>();
for (const day of report.days) for (const item of day.items) kinds.set(item.kind, (kinds.get(item.kind) ?? 0) + 1);
const works = new Set(report.days.flatMap((d) => d.items.map((i) => i.work).filter(Boolean)));

console.log(
  `${file.class ?? "(no class named)"}${file.teacher ? ` · ${file.teacher}` : ""}${file.schoolYear ? ` · ${file.schoolYear}` : ""}`,
);
const span = report.days.length
  ? ` (${report.days[0]!.date} to ${report.days[report.days.length - 1]!.date})`
  : "";
console.log(`${report.days.length} lesson days${span}, ${report.lines} lines, ${works.size} pieces of work`);
console.log(
  `Lines: ${
    [...kinds]
      .sort()
      .map(([k, n]) => `${k} ${n}`)
      .join(", ") || "none"
  }`,
);

const list = (title: string, items: string[]) => {
  if (items.length) {
    console.log(`\n${title} (${items.length}):`);
    for (const item of items) console.log(`  - ${item}`);
  }
};
list("Cannot be loaded", report.skipped);
list("Worth a second look in a problem list", report.warnings);
list("Counts that do not agree with the document", report.mismatches);
list("Worth knowing", report.observations);

const flagged = report.skipped.length + report.warnings.length + report.mismatches.length;
console.log(flagged === 0 ? "\nLooks good." : `\n${flagged} thing${flagged === 1 ? "" : "s"} to look at.`);
process.exit(strict && flagged > 0 ? 1 : 0);
