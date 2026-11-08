import test from "node:test";
import assert from "node:assert/strict";
import {
  firstFreeUsername,
  isValidUsername,
  normalizeUsername,
  suggestUsername,
} from "./username.js";

/* The login ID is the one thing a person types every time, on a phone that
   capitalises the first letter. These are the cases that have gone wrong before. */

test("a login ID compares case-insensitively and ignores stray spaces", () => {
  for (const typed of ["elisa", "Elisa", "ELISA", "  Elisa "]) {
    assert.equal(normalizeUsername(typed), "elisa");
  }
});

test("valid and invalid IDs", () => {
  for (const ok of ["jd", "jane.smith", "j_smith-2", "Jane.Smith", "jane@example.com"]) {
    assert.equal(isValidUsername(ok), true, ok);
  }
  for (const bad of ["", "j", ".jane", "-jane", "jane smith", "jane/smith", "a".repeat(65)]) {
    assert.equal(isValidUsername(bad), false, bad);
  }
});

test("a suggestion comes from the part of the email before the @", () => {
  assert.equal(suggestUsername("Jane.Smith@ducinaltum.academy"), "jane.smith");
  assert.equal(suggestUsername("j+tag@example.com"), "jtag");
  assert.equal(suggestUsername("@example.com"), "user");
  assert.equal(suggestUsername("x@example.com"), "user");
});

test("a clash gets the next free number", async () => {
  const taken = new Set(["sam", "sam2"]);
  const isTaken = async (candidate: string) => taken.has(candidate);
  assert.equal(await firstFreeUsername("Sam", isTaken), "sam3");
  assert.equal(await firstFreeUsername("pat", isTaken), "pat");
});
