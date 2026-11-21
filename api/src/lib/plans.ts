import { badRequest } from "./errors.js";

/* Lesson plans: what a class does on each lesson day.

   The shape comes from the plans the school already writes in Word. A day is a short list
   of lines. Some are class business (a topic, an activity, a test) and some are work for
   the student at home (read, review, write, prepare, complete). A piece of work is named
   once and comes round again on a later class day as a check or a due date, and its size —
   "(22 exercises)" — is counted from the problem list it was assigned with, so the check
   and the assignment cannot disagree. That is all this file does, with no database. */

export const PLAN_ITEM_KINDS = [
  "TOPIC",
  "ACTIVITY",
  "TEST",
  "READ",
  "REVIEW",
  "WRITE",
  "PREPARE",
  "WORK",
  "CHECK",
  "DUE",
  "NOTE",
] as const;
export type PlanItemKind = (typeof PLAN_ITEM_KINDS)[number];

/// The kinds that name a piece of work rather than carrying text of their own.
export const WORK_KINDS: readonly PlanItemKind[] = ["WORK", "CHECK", "DUE"];
export const isWorkKind = (kind: PlanItemKind) => WORK_KINDS.includes(kind);

/* --- Problem lists --------------------------------------------------------------- */

/// A list of problem numbers as the plans write them: "1, 3, 5, 9, 13", "1 - 10", "#1-5",
/// "pp. 105 - 106, #1-2". Page references are not problems and are dropped. Returns the
/// numbers sorted and without repeats, or null when the text is not a list of numbers at
/// all ("first half", "all of it") — those are shown as typed and not counted.
export function parseProblems(text: string | null | undefined): number[] | null {
  const typed = typedProblems(text);
  return typed ? [...new Set(typed)].sort((a, b) => a - b) : null;
}

/// Mistakes a problem list may be hiding: a number written twice, or one that steps
/// backwards ("29, 21, 33" for 31; "51, 5, 59" for 55). The list still counts; these are
/// only worth a second look. Empty for anything that is not a list of numbers.
export function problemListWarnings(text: string | null | undefined): string[] {
  const typed = typedProblems(text);
  if (!typed) return [];
  const warnings: string[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < typed.length; i++) {
    const n = typed[i]!;
    if (seen.has(n)) warnings.push(`${n} is listed twice`);
    else if (i > 0 && n < typed[i - 1]!) warnings.push(`${n} comes after ${typed[i - 1]}`);
    seen.add(n);
  }
  return warnings;
}

/// The numbers as typed, in order and with repeats, or null if the text is not a list.
function typedProblems(text: string | null | undefined): number[] | null {
  if (!text) return null;
  let rest = text
    .replace(/[ –—]/g, (c) => (c === " " ? " " : "-"))
    // page references: "pg. 105", "pp. 105 - 106"
    .replace(/\b(?:pp?|pg)s?\.?\s*\d+(?:\s*-\s*\d+)?\.?,?/gi, " ")
    .replace(/[#()]/g, " ")
    .replace(/\b(?:exercises?|problems?|questions?|nos?\.?)\b/gi, " ")
    .trim()
    .replace(/[.,]+$/, "");
  if (!/\d/.test(rest) || !/^[\d\s,\-]+$/.test(rest)) return null;

  const numbers: number[] = [];
  for (const part of rest.split(",")) {
    const piece = part.trim();
    if (!piece) continue;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(piece);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to < from || to - from > 500) return null;
      for (let n = from; n <= to; n++) numbers.push(n);
    } else if (/^\d+$/.test(piece)) {
      numbers.push(Number(piece));
    } else if (/^\d+(\s+\d+)+$/.test(piece)) {
      // "1 3 5": numbers separated by spaces only
      for (const n of piece.split(/\s+/)) numbers.push(Number(n));
    } else {
      return null;
    }
  }
  return numbers.length === 0 ? null : numbers;
}

/// Problem numbers written back compactly: runs of three or more become ranges.
/// [1,2,3,4,5,9,13] -> "1–5, 9, 13"; [1,3,5,7] stays as it is.
export function formatProblems(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    parts.push(j - i >= 2 ? `${sorted[i]}–${sorted[j]}` : sorted.slice(i, j + 1).join(", "));
    i = j + 1;
  }
  return parts.join(", ");
}

/// Everything a work set was assigned, put together: "#1-4" on Friday and "#5-8" on Monday
/// make eight problems. Parts that are not numbers ("first half") are left out.
export function unionProblems(scopes: (string | null | undefined)[]): number[] {
  const all = new Set<number>();
  for (const scope of scopes) for (const n of parseProblems(scope) ?? []) all.add(n);
  return [...all].sort((a, b) => a - b);
}

export interface ItemSize {
  /// How the problems read: what was typed, or the compact form of the sum of the parts.
  shown: string | null;
  /// How many problems, when they are numbers.
  count: number | null;
}

/// What an item's size is. A WORK item is its own scope. A CHECK or DUE item uses its own
/// scope if it has one, and otherwise adds up everything its work set was assigned.
export function itemSize(
  item: { kind: PlanItemKind; scope: string | null },
  assignedScopes: (string | null)[],
): ItemSize {
  if (item.kind === "WORK" || item.scope) {
    const numbers = parseProblems(item.scope);
    return { shown: item.scope, count: numbers ? numbers.length : null };
  }
  if (item.kind === "CHECK" || item.kind === "DUE") {
    const numbers = unionProblems(assignedScopes);
    return numbers.length ? { shown: formatProblems(numbers), count: numbers.length } : { shown: null, count: null };
  }
  return { shown: null, count: null };
}

/* --- Checking what a teacher saved ------------------------------------------------ */

export interface ItemInput {
  kind: PlanItemKind;
  text?: string | null;
  scope?: string | null;
  notes?: string[] | null;
  /// The title of the work set, for WORK, CHECK and DUE. Found by title in the class, or
  /// made if it is new.
  work?: string | null;
}

export interface CleanItem {
  kind: PlanItemKind;
  text: string;
  scope: string | null;
  notes: string[];
  work: string | null;
}

export const MAX_ITEMS_PER_DAY = 60;
const MAX_TEXT = 1000;
const MAX_SCOPE = 500;
const MAX_TITLE = 200;
const MAX_NOTES = 12;

/// A work set's title as it is stored: one line, single spaces.
export const cleanTitle = (title: string) => title.replace(/\s+/g, " ").trim();

/// A day's items, tidied and checked: text trimmed, empty notes dropped, and each kind
/// holding what it must (text for most; a work set's title for WORK, CHECK and DUE).
export function cleanItems(items: ItemInput[]): CleanItem[] {
  if (items.length > MAX_ITEMS_PER_DAY) {
    throw badRequest(`A day can hold at most ${MAX_ITEMS_PER_DAY} lines`);
  }
  return items.map((item, index) => {
    const line = `Line ${index + 1}`;
    const notes = (item.notes ?? []).map((n) => n.trim()).filter(Boolean);
    if (notes.length > MAX_NOTES) throw badRequest(`${line} has more than ${MAX_NOTES} notes`);
    if (notes.some((n) => n.length > MAX_TEXT)) throw badRequest(`${line} has a note that is too long`);

    if (isWorkKind(item.kind)) {
      const title = cleanTitle(item.work ?? "");
      if (!title) throw badRequest(`${line}: say which piece of work this is`);
      if (title.length > MAX_TITLE) throw badRequest(`${line}: the work's name is too long`);
      const scope = item.scope?.trim() || null;
      if (scope && scope.length > MAX_SCOPE) throw badRequest(`${line}: the problems are too long`);
      return { kind: item.kind, text: "", scope, notes, work: title };
    }

    const text = (item.text ?? "").trim();
    if (!text) throw badRequest(`${line} needs some text`);
    if (text.length > MAX_TEXT) throw badRequest(`${line} is too long`);
    return { kind: item.kind, text, scope: null, notes, work: null };
  });
}
