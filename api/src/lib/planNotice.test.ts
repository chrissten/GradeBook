import { test } from "node:test";
import assert from "node:assert/strict";
import { changedDates, describe, settle, verb } from "./planNotice.js";
import { todoItems, type WorkFacts } from "./planTodo.js";
import type { PublishedDay } from "./planPublication.js";

// --- What counts as a change ----------------------------------------------------------------

test("only a day whose content differs is a change: edited, added or cleared", () => {
  const before = new Map([["2026-12-08", "a"], ["2026-12-10", "b"], ["2026-12-15", "c"]]);
  const after = new Map([["2026-12-08", "a"], ["2026-12-10", "B"], ["2026-12-17", "d"]]);
  assert.deepEqual(changedDates(before, after), ["2026-12-10", "2026-12-15", "2026-12-17"]);
  assert.deepEqual(changedDates(before, new Map(before)), [], "a save that changed nothing records nothing");
});

// --- What one notice says ----------------------------------------------------------------------

// Sunday 6 December starts the week of Monday the 7th.
const published = new Set(["2026-12-06", "2026-12-13"]);

test("a week announced as new covers the edits made inside it", () => {
  const settled = settle(
    [
      { kind: "PUBLISHED", date: "2026-12-06" },
      { kind: "CHANGED", date: "2026-12-08" },
      { kind: "CHANGED", date: "2026-12-22" }, // a week that was never published: nobody's business
    ],
    published,
  );
  assert.deepEqual(settled, { weeks: ["2026-12-06"], days: [] });
});

test("an edit to an already-published week is listed once, in order", () => {
  const settled = settle(
    [
      { kind: "CHANGED", date: "2026-12-10" },
      { kind: "CHANGED", date: "2026-12-08" },
      { kind: "CHANGED", date: "2026-12-10" },
    ],
    published,
  );
  assert.deepEqual(settled, { weeks: [], days: ["2026-12-08", "2026-12-10"] });
});

test("a week that was withdrawn before anyone was told is not announced", () => {
  const settled = settle(
    [{ kind: "PUBLISHED", date: "2026-12-06" }, { kind: "CHANGED", date: "2026-12-08" }],
    new Set<string>(),
  );
  assert.deepEqual(settled, { weeks: [], days: [] });
});

test("the notice says what was published and what changed", () => {
  assert.equal(describe({ weeks: [], days: ["2026-12-08", "2026-12-10"] }), "Changed: Tue, Dec 8, Thu, Dec 10.");
  assert.equal(describe({ weeks: ["2026-12-06"], days: [] }), "Newly published: the week of Dec 7.");
  assert.equal(
    describe({ weeks: ["2026-12-06"], days: ["2026-12-15"] }),
    "Newly published: the week of Dec 7. Changed: Tue, Dec 15.",
  );
  assert.equal(
    describe({ weeks: [], days: ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"] }),
    "Changed: Tue, Dec 1, Wed, Dec 2, Thu, Dec 3, Fri, Dec 4 and 2 more.",
  );
  assert.equal(verb({ weeks: ["x"], days: [] }), "published");
  assert.equal(verb({ weeks: [], days: ["x"] }), "updated");
  assert.equal(verb({ weeks: ["x"], days: ["y"] }), "published and updated");
});

// --- The to-do list ------------------------------------------------------------------------------

const item = (
  kind: PublishedDay["items"][number]["kind"],
  text: string,
  extra: Partial<PublishedDay["items"][number]> = {},
): PublishedDay["items"][number] => ({
  id: `${kind}${text}`, kind, text, scope: null, notes: [], work: null, shown: null, count: null, warnings: [], ...extra,
});
const work = (id: string, title: string) => ({ id, title });
const day = (date: string, published: boolean, items: PublishedDay["items"], type: PublishedDay["type"] = "CAMPUS"): PublishedDay => ({
  date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay(), type, name: null, week: 1, noClass: null, published, items,
});

const facts = new Map<string, WorkFacts>([
  ["w1", { assignedOn: "2026-12-04", hasDue: true }],
  ["w2", { assignedOn: "2026-12-07", hasDue: false }],
]);
const geometry = { classId: "g", className: "Geometry", canSeeDrafts: false };

test("homework is on the to-do list the day it is checked, with the day it was set", () => {
  const days = [
    day("2026-12-04", true, [item("WORK", "", { work: work("w1", "Lesson 2.6"), shown: "1-22", count: 22 })], "HOMESCHOOL"),
    day("2026-12-08", true, [item("CHECK", "", { work: work("w1", "Lesson 2.6"), shown: "1-22", count: 22 })]),
  ];
  const items = todoItems(geometry, days, facts, "2026-12-01", "2026-12-31");
  assert.equal(items.length, 1);
  assert.deepEqual(
    { date: items[0]!.date, kind: items[0]!.kind, title: items[0]!.title, count: items[0]!.count, assignedOn: items[0]!.assignedOn },
    { date: "2026-12-08", kind: "CHECK", title: "Lesson 2.6", count: 22, assignedOn: "2026-12-04" },
  );
});

test("work that is never checked or collected is listed on the day it is assigned", () => {
  const days = [day("2026-12-07", true, [item("WORK", "", { work: work("w2", "Read the cell"), scope: "pp. 10-14", shown: "pp. 10-14" })], "HOMESCHOOL")];
  const [one] = todoItems(geometry, days, facts, "2026-12-01", "2026-12-31");
  assert.deepEqual({ date: one!.date, kind: one!.kind, title: one!.title, detail: one!.detail }, { date: "2026-12-07", kind: "WORK", title: "Read the cell", detail: "pp. 10-14" });
});

test("tests and the day's reading, writing, preparing and reviewing are there; class topics are not", () => {
  const days = [
    day("2026-12-08", true, [
      item("TOPIC", "Chapter 3 lecture"),
      item("ACTIVITY", "Lab"),
      item("NOTE", "Bring a calculator"),
      item("TEST", "Chapter 3 Test"),
      item("READ", "Chapter 4", { scope: "pp. 80-95" }),
      item("REVIEW", "Study for the test"),
    ]),
  ];
  const kinds = todoItems(geometry, days, facts, "2026-12-01", "2026-12-31").map((i) => `${i.kind}:${i.title}`);
  assert.deepEqual(kinds, ["TEST:Chapter 3 Test", "READ:Chapter 4", "REVIEW:Study for the test"]);
});

test("a family sees nothing from a draft week; the class's own teacher-parent sees it, marked", () => {
  const days = [day("2026-12-08", false, [item("TEST", "Chapter 3 Test")]), day("2026-12-10", true, [item("TEST", "Chapter 4 Test")])];
  assert.deepEqual(todoItems(geometry, days, facts, "2026-12-01", "2026-12-31").map((i) => i.title), ["Chapter 4 Test"]);
  const teaching = todoItems({ ...geometry, canSeeDrafts: true }, days, facts, "2026-12-01", "2026-12-31");
  assert.deepEqual(teaching.map((i) => [i.title, i.draft]), [["Chapter 3 Test", true], ["Chapter 4 Test", false]]);
});

test("only the days asked for, and only lesson days", () => {
  const days = [
    day("2026-11-30", true, [item("TEST", "Early")]),
    day("2026-12-08", true, [item("TEST", "In range")]),
    day("2026-12-25", true, [item("TEST", "Christmas")], "CLOSED"),
  ];
  assert.deepEqual(todoItems(geometry, days, facts, "2026-12-01", "2026-12-31").map((i) => i.title), ["In range"]);
});
