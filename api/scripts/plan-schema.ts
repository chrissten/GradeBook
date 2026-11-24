/* Writes the JSON Schema of the lesson plan file to docs/plan-format/lesson-plan.schema.json,
   from the same rules the app checks files with (src/lib/planFile.ts), so the two cannot drift.

     npm run plan:schema

   An editor that understands JSON Schema (VS Code does) then checks and completes a plan file as
   it is typed, when the file names it: "$schema": "../docs/plan-format/lesson-plan.schema.json" */

import { mkdirSync, writeFileSync } from "node:fs";
import { zodToJsonSchema } from "zod-to-json-schema";
import { PLAN_FORMAT, planFileSchema } from "../src/lib/planFile.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const schema = zodToJsonSchema(planFileSchema, { $refStrategy: "none", target: "jsonSchema7" }) as Record<string, any>;

// The rule that a day is named by a date, or by a week and a weekday, is a refinement the
// converter drops, so it is written back in.
schema.properties.days.items.anyOf = [{ required: ["date"] }, { required: ["week", "weekday"] }];

const out = {
  ...schema,
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://github.com/chrissten/GradeBook/docs/plan-format/lesson-plan.schema.json",
  title: `${PLAN_FORMAT} (version 1)`,
  description:
    "One class's lesson plan: the days it meets and what happens on each. Written by the app's export and by the Word and Excel extractors, read by the app's import. See docs/plan-format/README.md.",
};
const dir = new URL("../../docs/plan-format/", import.meta.url);
mkdirSync(dir, { recursive: true });
const path = new URL("lesson-plan.schema.json", dir);
writeFileSync(path, JSON.stringify(out, null, 2) + "\n");
console.log(`Wrote ${path.pathname.replace(/^\/([A-Za-z]:)/, "$1")}`);
