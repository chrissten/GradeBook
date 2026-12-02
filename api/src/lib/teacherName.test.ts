import assert from "node:assert/strict";
import { test } from "node:test";
import { teacherName } from "./teacherName.js";

test("a teacher with a title is named by it and the last name", () => {
  assert.equal(teacherName({ firstName: "Chris", lastName: "Stehno", honorific: "Mr" }), "Mr Stehno");
  assert.equal(teacherName({ firstName: "Chris", lastName: "Stehno", honorific: " Dr " }), "Dr Stehno");
});

test("without a title it is the full name", () => {
  assert.equal(teacherName({ firstName: "Chris", lastName: "Stehno" }), "Chris Stehno");
  assert.equal(teacherName({ firstName: "Chris", lastName: "Stehno", honorific: null }), "Chris Stehno");
  assert.equal(teacherName({ firstName: "Chris", lastName: "Stehno", honorific: "  " }), "Chris Stehno");
});
