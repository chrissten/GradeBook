import { test } from "node:test";
import assert from "node:assert/strict";
import { SYSTEM_GRADE_CODES } from "./defaults.js";

const byCode = new Map(SYSTEM_GRADE_CODES.map((c) => [c.code, c]));

test("the school's eight gradebook codes are seeded, in order", () => {
  assert.deepEqual(
    SYSTEM_GRADE_CODES.map((c) => c.code),
    ["MWP", "MWA", "MUR", "INC", "REDO", "ABS", "GP", "EX"],
  );
  assert.ok(SYSTEM_GRADE_CODES.every((c) => c.isSystem));
  assert.ok(SYSTEM_GRADE_CODES.every((c) => c.code.length <= 4));
});

test("missing, make-up, incomplete and redo work counts as zero", () => {
  for (const code of ["MWP", "MWA", "MUR", "INC", "REDO"]) {
    assert.equal(byCode.get(code)?.treatment, "ZERO", code);
  }
});

test("ABS and EX leave the grade alone; GP waits in the queue", () => {
  assert.equal(byCode.get("ABS")?.treatment, "EXCLUDED");
  assert.equal(byCode.get("EX")?.treatment, "EXCLUDED");
  assert.equal(byCode.get("GP")?.treatment, "PENDING");
});

test("only MWP carries a late penalty", () => {
  assert.equal(byCode.get("MWP")?.penaltyPercent, "10");
  for (const c of SYSTEM_GRADE_CODES.filter((c) => c.code !== "MWP")) {
    assert.ok(c.penaltyPercent == null, `${c.code} should have no penalty`);
  }
});
