import test from "node:test";
import assert from "node:assert/strict";
import { markText, readCell } from "./spreadsheet.js";

const codes = [{ id: "mwp", code: "MWP", label: "Missing work — present" }];

test("points followed by L or late are late points", () => {
  for (const text of ["9L", "9 l", "9 late", "9 LATE", "8.5L"]) {
    const reading = readCell(text, codes);
    assert.equal(reading.isLate, true, text);
    assert.equal(reading.points, text.startsWith("8.5") ? 8.5 : 9, text);
    assert.equal(reading.codeId, null, text);
  }
});

test("plain points and codes are not late", () => {
  assert.deepEqual(readCell(9, codes), { points: 9, codeId: null, isLate: false, skip: false });
  assert.equal(readCell("9", codes).isLate, false);
  assert.equal(readCell("MWP", codes).codeId, "mwp");
  assert.ok(readCell("L", codes).error);
});

test("a downloaded late mark reads back in as the same mark", () => {
  const text = markText({ points: 9, isLate: true, code: null });
  assert.equal(text, "9L");
  const reading = readCell(String(text), codes);
  assert.equal(reading.points, 9);
  assert.equal(reading.isLate, true);
});
