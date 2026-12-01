/* Assignment IDs: one stable name for each piece of homework in each class.

     2627_Alg2_5.1_Exercises
     ^^^^ ^^^^ ^^^^^^^^^^^^^
     year class  the assignment

   The ID is what ties together the lesson plan, the gradebook, the homework dropbox (and the
   S3 folder the scans land in) and the folders of scans on a teacher's own computer, so that
   "what is due, who handed it in, where is it, has it been graded" can all be asked of one
   name. It is made once, when the work first appears, and then kept: renaming the work later
   does not change its ID, because files already filed under it would be lost.

   Everything here is pure (no database), so the offline plan checker makes the same IDs the
   app does. See assignmentCodeDb.ts for the part that reads and writes the tables. */

/// What an ID may be made of: letters, digits, dot, dash and underscore, starting with a letter or
/// digit. Safe in a file name, a folder name, a URL and an S3 key, on every system.
export const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const MAX_CODE_LENGTH = 80;
/// The assignment part is cut to this many characters, at a word end where it can be.
const MAX_SLUG_LENGTH = 44;

/// "2627" for the school year that school day `day` (YYYY-MM-DD) falls in. A school year runs
/// from July to June, so Sept 2026 and March 2027 are both 2627.
export function yearTag(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const start = month >= 7 ? year : year - 1;
  return `${String(start).slice(-2)}${String(start + 1).slice(-2)}`;
}

const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5" };

/// The short class part of an ID, worked out from the class's name: "Algebra II" is "Alg2",
/// "Geometry" is "Geom", "Introductory Physics" is "Phys". A teacher can set their own on the
/// class; this is only what is used until they do.
export function subjectCodeFor(className: string): string {
  const name = className.replace(/\([^)]*\)/g, " ");
  // [pattern, code, whether a trailing level ("II", "2") is added to the code]
  const known: [RegExp, string, boolean][] = [
    [/\balgebra\s*(?:ii|2)\b/i, "Alg2", false],
    [/\balgebra\s*(?:i|1)\b/i, "Alg1", false],
    [/\balgebra\b/i, "Alg", false],
    [/\bgeometry\b/i, "Geom", false],
    [/\bpre-?calc/i, "PreCalc", false],
    [/\bcalculus\b/i, "Calc", false],
    [/\btrig/i, "Trig", false],
    [/\bphysics\b/i, "Phys", false],
    [/\bchemistry\b/i, "Chem", false],
    [/\bbiology\b/i, "Bio", false],
    [/\blatin\b/i, "Latin", true],
    [/\bliterature\b/i, "Lit", true],
    [/\bcomposition\b/i, "Comp", true],
    [/\bhistory\b/i, "Hist", true],
    [/\bgrammar\b/i, "Gram", true],
  ];
  const words = name.match(/[A-Za-z]+|\d+/g) ?? [];
  const last = words.length > 1 ? words[words.length - 1]!.toLowerCase() : "";
  const level = ROMAN[last] ?? (/^\d+$/.test(last) ? last : "");

  for (const [pattern, code, withLevel] of known) {
    if (pattern.test(name)) return withLevel ? `${code}${level}` : code;
  }
  const first = words.find((w) => !/^(introductory|intro|honors|advanced|the|a|an|of|and)$/i.test(w) && !/^\d+$/.test(w)) ?? "Class";
  return `${first.slice(0, 4).replace(/^./, (c) => c.toUpperCase())}${level}`;
}

/// The assignment part of an ID, from the work's title. The chapter and lesson numbers are kept
/// (a Geometry "Ch. 7 L1" becomes "7.1"), the page numbers are dropped, and what is left of the
/// words is joined with underscores:
///
///   "Chapter 5. Lesson 5.1 Exercises"               -> 5.1_Exercises
///   "Ch. 7 L1 Set III"                              -> 7.1_Set_III
///   "Chapters R-6 Cumulative Review Exercises. pp. 452 - 453" -> R-6_Cumulative_Review_Exercises
///   "Ch. 4 Energy: Calculation Set 1, pg. 105"      -> 4_Energy_Calculation_Set_1
export function assignmentSlug(title: string): string {
  let text = title.replace(/\s+/g, " ").trim();

  // Page references ("pg. 105", "pp. 222 - 224", ", pages 5 and 6") say where, not what.
  text = text.replace(/[\s,.;:]*\b(?:pp?|pgs?|pages?)\b\.?\s*#?\d[\d\s,\-–—#and&]*$/i, "");

  // "Chapter 5. Lesson 5.1" and "Ch. 7 L1": the lesson number carries the chapter.
  text = text.replace(
    /\bch(?:apters?|\.)?\s*([A-Za-z]?\d+[A-Za-z]?)\s*[.:,]?\s*(?:lessons?|l)\s*(\d+(?:\.\d+)?)\b/i,
    (_all, chapter: string, lesson: string) => (lesson.includes(".") ? lesson : `${chapter}.${lesson}`),
  );
  // What chapter and lesson words are left are just labels in front of a number.
  text = text.replace(/\bch(?:apters?|\.)\s*(?=[A-Za-z]?-?\d)/gi, "").replace(/\bch(?=\d)/gi, "");
  text = text.replace(/\blessons?\s*(?=\d)/gi, "");

  const words = text
    .replace(/[’'`´�]/g, "")
    .split(/[^A-Za-z0-9.\-]+/)
    .map((w) => w.replace(/^[.\-]+|[.\-]+$/g, ""))
    .filter(Boolean);

  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}_${word}` : word;
    if (next.length > MAX_SLUG_LENGTH && slug) break;
    slug = next;
  }
  return slug.slice(0, MAX_SLUG_LENGTH) || "Assignment";
}

export interface CodeParts {
  /// The day the work is first on the calendar (YYYY-MM-DD); gives the school year.
  day: string;
  /// The class part ("Alg2").
  subject: string;
  /// The work's title.
  title: string;
}

export const makeCode = ({ day, subject, title }: CodeParts): string =>
  `${yearTag(day)}_${subject}_${assignmentSlug(title)}`.slice(0, MAX_CODE_LENGTH);

/// `code`, or `code_2`, `code_3` ... the first not already in `taken`. Two titles can boil down
/// to the same words ("Ch. 7 L1" and "Chapter 7. Lesson 7.1"); the second is told apart this way.
export function uniqueCode(code: string, taken: ReadonlySet<string>): string {
  if (!taken.has(code)) return code;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = `${code.slice(0, MAX_CODE_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/// Why `code` cannot be an ID, or null if it can. A teacher may type their own.
export function codeProblem(code: string): string | null {
  if (!code) return "Type an ID";
  if (code.length > MAX_CODE_LENGTH) return `An ID can be at most ${MAX_CODE_LENGTH} characters`;
  if (!CODE_PATTERN.test(code)) return "Use only letters, digits, dots, dashes and underscores, with no spaces";
  return null;
}

/// IDs for each title in a class, in the order given, each told apart from the ones before it and
/// from `taken`. For the offline checker, which has no database to ask.
export function codesForTitles(
  titles: { title: string; day: string }[],
  subject: string,
  taken: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const used = new Set(taken);
  const result = new Map<string, string>();
  for (const { title, day } of titles) {
    if (result.has(title)) continue;
    const code = uniqueCode(makeCode({ day, subject, title }), used);
    used.add(code);
    result.set(title, code);
  }
  return result;
}

/// Normalises a name for comparing a typed name with a roster: case, accents, extra spaces and
/// punctuation do not count. This is the only fuzziness the dropbox allows.
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’'`.]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase();
}
