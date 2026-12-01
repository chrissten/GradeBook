/* Lists the assignment IDs a lesson plan file will get, without touching any database.

     npm run plan:ids -- planning/examples/algebra-ii.fall.plan.json
     npm run plan:ids -- file.plan.json --csv > ids.csv
     npm run plan:ids -- file.plan.json --class Alg2      (use this class part instead of the one worked out from the file)

   An ID names one piece of homework in one class: year, class, assignment (2627_Alg2_5.1_Exercises).
   It is what ties the lesson plan, the gradebook, the homework dropbox and the folders of scans
   together. This makes the same IDs the app makes when the file is imported, as long as nobody has
   changed an ID in the app since: the app is the record, and this is the preview. */

import { readFileSync } from "node:fs";
import { daysBetween } from "../src/lib/calendar.js";
import { DIA_2026_27 } from "../src/lib/diaCalendar.js";
import { codesForTitles, subjectCodeFor } from "../src/lib/assignmentCode.js";
import { checkPlanFile, parsePlanFile } from "../src/lib/planFile.js";

const args = process.argv.slice(2);
const csv = args.includes("--csv");
const classFlag = args.indexOf("--class");
const classOverride = classFlag >= 0 ? args[classFlag + 1] : undefined;
const path = args.find((a, i) => !a.startsWith("--") && (classFlag < 0 || i !== classFlag + 1));
if (!path) {
  console.error("Usage: npm run plan:ids -- <file.plan.json> [--csv] [--class Alg2]");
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
const subject = classOverride ?? subjectCodeFor(file.class ?? "Class");

interface Row {
  title: string;
  first: string;
  assigned: string;
  checked: string;
  handedIn: string;
}
const rows = new Map<string, Row>();
for (const day of report.days) {
  for (const item of day.items) {
    if (!item.work) continue;
    const row = rows.get(item.work) ?? { title: item.work, first: day.date, assigned: "", checked: "", handedIn: "" };
    if (item.kind === "WORK" && !row.assigned) row.assigned = day.date;
    if (item.kind === "CHECK" && !row.checked) row.checked = day.date;
    if (item.kind === "DUE" && !row.handedIn) row.handedIn = day.date;
    rows.set(item.work, row);
  }
}

const codes = codesForTitles([...rows.values()].map((r) => ({ title: r.title, day: r.assigned || r.first })), subject);
// Due is the day it is handed in, else the day it is checked in class, as in the gradebook.
const list = [...rows.values()].map((r) => ({ id: codes.get(r.title)!, ...r, due: r.handedIn || r.checked }));

if (csv) {
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  console.log("id,title,assigned,due");
  for (const r of list) console.log([r.id, r.title, r.assigned, r.due].map(q).join(","));
} else {
  console.error(`${file.class ?? "(no class named)"} · class part "${subject}" · ${list.length} pieces of work`);
  const width = Math.max(...list.map((r) => r.id.length), 2);
  for (const r of list) console.log(`${r.id.padEnd(width)}  ${r.assigned || "—".padEnd(10)}  ${r.due || "—".padEnd(10)}  ${r.title}`);
}
