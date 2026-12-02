/* Folds a class's per-term gradebooks (a Fall one and a Spring one) into the one gradebook it has for
   the whole year. Shows what it would do; changes nothing until given --write.

     npm run gradebooks:merge                       (what would change, every class)
     npm run gradebooks:merge -- --write            (do it)
     npm run gradebooks:merge -- --class "Algebra II" --write

   A class with one gradebook is left alone, unless it is named with --class. */

import { PrismaClient } from "@prisma/client";
import { mergeClassGradebooks } from "../src/lib/mergeGradebooks.js";

const args = process.argv.slice(2);
const write = args.includes("--write");
const flag = args.indexOf("--class");
const className = flag >= 0 ? args[flag + 1] : undefined;

const db = new PrismaClient();
try {
  let sectionId: string | undefined;
  if (className) {
    const found = await db.courseSection.findFirst({ where: { name: { equals: className, mode: "insensitive" } } });
    if (!found) {
      console.error(`No class called "${className}".`);
      process.exit(1);
    }
    sectionId = found.id;
  }
  const reports = await mergeClassGradebooks(db, { write, sectionId });
  if (reports.length === 0) console.log("Every class already has one gradebook for the year. Nothing to do.");
  for (const r of reports) {
    console.log(`\n${r.className}`);
    console.log(`  keeps: ${r.kept}${r.untied ? " (loses its term)" : ""}${r.renamedTo ? `, renamed "${r.renamedTo}"` : ""}`);
    for (const f of r.folded) {
      console.log(
        `  folds in: ${f.name} — ${f.assignments} assignment(s), ${f.finalGrades} final grade(s) → ${f.deleted ? (write ? "deleted" : "would be deleted") : "KEPT (not empty)"}`,
      );
      for (const l of f.left) console.log(`    note: ${l}`);
    }
    if (r.categoriesAdded.length) console.log(`  categories added (weight 0): ${[...new Set(r.categoriesAdded)].join(", ")}`);
  }
  console.log(write ? "\nDone." : "\nNothing changed. Add --write to do it.");
} finally {
  await db.$disconnect();
}
