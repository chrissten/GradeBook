import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applicableSchoolYears,
  canMoveTo,
  familyCanEdit,
  familyCanUpload,
  familyStatus,
  hashApplicationToken,
  looksLikeToken,
  missingForSubmit,
  newApplicationToken,
} from "./admissions.js";

const child = {
  firstName: "Eleanor",
  lastName: "Ward",
  birthDate: new Date("2016-04-02"),
  gradeApplying: "5",
  schoolYear: "2027-2028",
  addressLine1: "12 Oak St",
  city: "Dallas",
  state: "TX",
  postalCode: "75201",
};

const mother = {
  firstName: "Anne",
  lastName: "Ward",
  relationship: "Mother",
  email: "anne@example.com",
  phone: null,
  sameAddress: true,
  addressLine1: null,
  city: null,
  state: null,
  postalCode: null,
};

test("a token is long, random, and only its hash is kept", () => {
  const a = newApplicationToken();
  const b = newApplicationToken();
  assert.notEqual(a.token, b.token);
  assert.ok(looksLikeToken(a.token));
  assert.equal(a.tokenHash, hashApplicationToken(a.token));
  assert.notEqual(a.tokenHash, a.token);
});

test("anything that is not a token is refused before the database is asked", () => {
  assert.ok(!looksLikeToken(undefined));
  assert.ok(!looksLikeToken(""));
  assert.ok(!looksLikeToken("short"));
  assert.ok(!looksLikeToken("a".repeat(42) + "/"));
});

test("a complete application with one parent is ready to submit", () => {
  assert.deepEqual(missingForSubmit(child, [mother]), []);
});

test("an application says in words what is still missing", () => {
  const missing = missingForSubmit({ ...child, birthDate: null, city: "" }, []);
  assert.ok(missing.includes("The student's date of birth"));
  assert.ok(missing.includes("The student's home address"));
  assert.ok(missing.includes("At least one parent or guardian"));
});

test("each parent needs a name, a relationship and a way to be reached; one needs an email", () => {
  const father = { ...mother, firstName: "Tom", relationship: "", email: null, phone: null };
  const missing = missingForSubmit(child, [father]);
  assert.ok(missing.includes("Tom Ward: relationship to the student"));
  assert.ok(missing.includes("Tom Ward: an email address or a phone number"));
  assert.ok(missing.includes("An email address for at least one parent or guardian"));

  // A second parent reachable by phone alone is fine, as long as someone has an email.
  assert.deepEqual(missingForSubmit(child, [mother, { ...father, relationship: "Father", phone: "555-0100" }]), []);
});

test("a half-typed email is saved, but stops the application being submitted", () => {
  assert.deepEqual(missingForSubmit(child, [{ ...mother, email: "anne@" }]), [
    "Anne Ward: check the email address",
    "An email address for at least one parent or guardian",
  ]);
});

test("a parent living elsewhere needs their own address", () => {
  const apart = { ...mother, sameAddress: false };
  assert.deepEqual(missingForSubmit(child, [apart]), ["Anne Ward: their address"]);
  assert.deepEqual(
    missingForSubmit(child, [{ ...apart, addressLine1: "9 Elm", city: "Plano", state: "TX", postalCode: "75023" }]),
    [],
  );
});

test("the family edits only a draft, but can add documents while the office is deciding", () => {
  assert.ok(familyCanEdit("DRAFT"));
  assert.ok(!familyCanEdit("SUBMITTED"));
  assert.ok(familyCanUpload("SUBMITTED"));
  assert.ok(familyCanUpload("REVIEWING"));
  assert.ok(!familyCanUpload("ACCEPTED"));
  assert.ok(!familyCanUpload("ENROLLED"));
});

test("a family never reads the decision off the link", () => {
  for (const status of ["ACCEPTED", "WAITLISTED", "DECLINED", "ENROLLED", "REVIEWING"] as const) {
    assert.equal(familyStatus(status), "SUBMITTED");
  }
  assert.equal(familyStatus("DRAFT"), "DRAFT");
});

test("enrolled is reached only by enrolling, and never left", () => {
  assert.ok(canMoveTo("SUBMITTED", "ACCEPTED"));
  assert.ok(canMoveTo("ACCEPTED", "DRAFT"));
  assert.ok(!canMoveTo("ACCEPTED", "ENROLLED"));
  assert.ok(!canMoveTo("ENROLLED", "DECLINED"));
});

test("families apply for this school year or the next", () => {
  assert.deepEqual(applicableSchoolYears(new Date(2026, 11, 7)), ["2026-2027", "2027-2028"]);
  assert.deepEqual(applicableSchoolYears(new Date(2027, 2, 1)), ["2026-2027", "2027-2028"]);
  assert.deepEqual(applicableSchoolYears(new Date(2027, 7, 1)), ["2027-2028", "2028-2029"]);
});
