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

/// What each kind of line is called when a plan is read, in the words the school's plans
/// use. (The editor has its own copy in web/src/api/plans.ts; the Word export uses this one.)
export const PLAN_KIND_LABELS: Record<PlanItemKind, string> = {
  TOPIC: "Class",
  ACTIVITY: "Activity",
  TEST: "Test",
  CHECK: "Independent work check",
  DUE: "Due",
  READ: "Read",
  REVIEW: "Review / study",
  WRITE: "Write",
  PREPARE: "Prepare",
  WORK: "Complete",
  NOTE: "Note",
};

/// The kinds that name a piece of work rather than carrying text of their own.
export const WORK_KINDS: readonly PlanItemKind[] = ["WORK", "CHECK", "DUE"];
export const isWorkKind = (kind: PlanItemKind) => WORK_KINDS.includes(kind);

/* --- Problem lists --------------------------------------------------------------- */

/// A list of problem numbers as the plans write them: "1, 3, 5, 9, 13", "1 - 10", "#1-5",
/// "pp. 105 - 106, #1-2". A range may take "odd" or "even" (also "odds", "evens", "every
/// odd", "EO"), before or after it: "3-37 odds, 39, 41, 45" is 3, 5, 7 ... 37, 39, 41, 45.
/// Page references are not problems and are dropped.
///
/// A semicolon starts another set with its own numbering: "1-10; 1-25 odds" is ten problems
/// and then thirteen more. Without it, a number written twice is one problem (a typo).
///
/// Returns each set's numbers, sorted and without repeats, or null when the text is not a
/// list of numbers at all ("first half", "all of it") — those are shown as typed and not
/// counted.
export function problemSets(text: string | null | undefined): number[][] | null {
  return typedProblems(text)?.sets.map(sortedUnique) ?? null;
}

/// Every problem in the list, one set after another, so the length is how many there are.
export function parseProblems(text: string | null | undefined): number[] | null {
  return problemSets(text)?.flat() ?? null;
}

const sortedUnique = (numbers: Iterable<number>) => [...new Set(numbers)].sort((a, b) => a - b);

/// Mistakes a problem list may be hiding: a number written twice, or one that steps
/// backwards ("29, 21, 33" for 31; "51, 5, 59" for 55). The list still counts; these are
/// only worth a second look. Empty for anything that is not a list of numbers.
export function problemListWarnings(text: string | null | undefined): string[] {
  const typed = typedProblems(text);
  if (!typed) return [];
  const warnings: string[] = [];
  // Each set is checked by itself: the next one is expected to start over.
  for (const numbers of typed.sets) {
    const repeated: number[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < numbers.length; i++) {
      const n = numbers[i]!;
      if (seen.has(n)) repeated.push(n);
      else if (i > 0 && n < numbers[i - 1]!) warnings.push(`${n} comes after ${numbers[i - 1]}`);
      seen.add(n);
    }
    // Two sets typed as one repeat a whole run; that is one thing to look at, not thirty-five.
    const again = [...new Set(repeated)];
    if (again.length === 1) warnings.push(`${again[0]} is listed twice`);
    else if (again.length > 1) warnings.push(`${formatProblems(again)} are listed twice`);
  }
  return [...warnings, ...typed.left];
}

interface TypedSet {
  /// The numbers as typed, in order and with repeats.
  numbers: number[];
  /// Numbers an "odd" or "even" took out that the typing named outright ("2-38 odds" has no 2).
  left: string[];
}

interface TypedProblems {
  /// One list of numbers for each semicolon-separated set, as typed.
  sets: number[][];
  left: string[];
}

type Parity = "odd" | "even";

/// "odd", "odds", "every odd", "all even", "odd-numbered", "evens only", and the plans' own "EO".
const PARITY_WORD =
  /\b(?:(?:every|all|the)\s+)?(?:(odd|even)s?|(eo))\b(?:[\s-]*numbered)?(?:\s+(?:only|numbers?|ones?))?/gi;

/// A piece of a list with its "odd" or "even" taken out. `mixed` if it says both.
function takeParity(piece: string): { body: string; parity: Parity | null; mixed: boolean } {
  const found = new Set<Parity>();
  const body = piece
    .replace(PARITY_WORD, (_all, word: string | undefined) => {
      found.add(word ? (word.toLowerCase() as Parity) : "odd");
      return " ";
    })
    .trim();
  return { body, parity: found.size === 1 ? [...found][0]! : null, mixed: found.size > 1 };
}

/// What a list says, or null if the text is not a list of numbers.
function typedProblems(text: string | null | undefined): TypedProblems | null {
  if (!text) return null;
  const rest = text
    .replace(/[ –—]/g, (c) => (c === " " ? " " : "-"))
    // page references: "pg. 105", "pp. 105 - 106"
    .replace(/\b(?:pp?|pg)s?\.?\s*\d+(?:\s*-\s*\d+)?\.?,?/gi, " ")
    .replace(/[#()]/g, " ")
    .replace(/\b(?:exercises?|problems?|questions?|nos?\.?)\b/gi, " ");

  const sets: number[][] = [];
  const left: string[] = [];
  for (const part of rest.split(";")) {
    const body = part.trim().replace(/[.,]+$/, "");
    if (!body) continue;
    const set = typedSet(body);
    if (!set) return null;
    sets.push(set.numbers);
    left.push(...set.left);
  }
  return sets.length === 0 ? null : { sets, left };
}

/// One set of a list, with page references already gone.
function typedSet(rest: string): TypedSet | null {
  // Split into pieces first, so "odds" goes with the range it sits beside.
  const pieces: { body: string; parity: Parity | null }[] = [];
  for (const raw of rest.split(",")) {
    const taken = takeParity(raw);
    if (taken.mixed) return null;
    if (!taken.body) {
      if (!taken.parity) continue;
      // "3-37, odds": a word on its own belongs to the piece before it
      const before = pieces[pieces.length - 1];
      if (!before || before.parity) return null;
      before.parity = taken.parity;
      continue;
    }
    pieces.push({ body: taken.body, parity: taken.parity });
  }

  const numbers: number[] = [];
  const left: string[] = [];
  for (const { body, parity } of pieces) {
    let candidates: number[];
    let isRange = false;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(body);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to < from || to - from > 500) return null;
      candidates = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      isRange = true;
    } else if (/^\d+$/.test(body)) {
      candidates = [Number(body)];
    } else if (/^\d+(\s+\d+)+$/.test(body)) {
      // "1 3 5": numbers separated by spaces only
      candidates = body.split(/\s+/).map(Number);
    } else {
      return null;
    }

    const wanted = parity === "odd" ? 1 : 0;
    const kept = parity ? candidates.filter((n) => n % 2 === wanted) : candidates;
    if (kept.length === 0) return null;
    if (parity) {
      // Inside a range the odd ones are the point; only an end that was named is worth a word.
      const named = isRange ? [candidates[0]!, candidates[candidates.length - 1]!] : candidates;
      for (const n of named) if (n % 2 !== wanted) left.push(`${n} is not ${parity}, so it is left out`);
    }
    numbers.push(...kept);
  }
  return numbers.length === 0 ? null : { numbers, left };
}

/// Problem numbers written back compactly: runs of three or more become ranges, and five or
/// more every-other numbers become "odd" or "even" ranges.
/// [1,2,3,4,5,9,13] -> "1–5, 9, 13"; [1,3,5,7] stays as it is; 3,5 ... 37 -> "3–37 odd".
export function formatProblems(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    if (j - i >= 2) {
      parts.push(`${sorted[i]}–${sorted[j]}`);
      i = j + 1;
      continue;
    }
    let k = i;
    while (k + 1 < sorted.length && sorted[k + 1] === sorted[k]! + 2) k++;
    if (k - i >= 4) {
      parts.push(`${sorted[i]}–${sorted[k]} ${sorted[i]! % 2 ? "odd" : "even"}`);
      i = k + 1;
      continue;
    }
    parts.push(...sorted.slice(i, j + 1).map(String));
    i = j + 1;
  }
  return parts.join(", ");
}

/// Everything a work set was assigned, put together: "#1-4" on Friday and "#5-8" on Monday
/// make eight problems. Parts that are not numbers ("first half") are left out. Sets that are
/// numbered separately stay apart, matched by their order: first with first, and so on.
export function unionSets(scopes: (string | null | undefined)[]): number[][] {
  const all: Set<number>[] = [];
  for (const scope of scopes) {
    (problemSets(scope) ?? []).forEach((set, i) => {
      const into = (all[i] ??= new Set());
      for (const n of set) into.add(n);
    });
  }
  return all.map(sortedUnique);
}

export function unionProblems(scopes: (string | null | undefined)[]): number[] {
  return unionSets(scopes).flat();
}

/// Sets written back as they are typed: "1–10; 1–25 odd".
export const formatSets = (sets: number[][]) => sets.map(formatProblems).join("; ");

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
    const sets = unionSets(assignedScopes);
    const count = sets.flat().length;
    return count ? { shown: formatSets(sets), count } : { shown: null, count: null };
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
