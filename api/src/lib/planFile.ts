import { z } from "zod";
import { isLessonDay, type DayInfo } from "./calendar.js";
import {
  PLAN_ITEM_KINDS,
  cleanItems,
  isWorkKind,
  itemSize,
  problemListWarnings,
  type ItemInput,
  type PlanItemKind,
} from "./plans.js";
import type { PlanDayView } from "./planDb.js";
import { whyNoPlan } from "./planDb.js";

/* The lesson plan file: one class's plan as plain JSON that can be written, edited and checked
   outside the app, and loaded back in.

   It is the same shape the Word and Excel extractors produce and the site exports, so a plan can
   travel app -> file -> a conversation with an assistant -> file -> app without a rewrite. A day is
   named by a calendar date, or by a school week and weekday (1 = Monday ... 5 = Friday) when the
   plan was written without dates; the calendar turns the second into the first. This file is
   rules only (no database), so the checker runs anywhere. Documented in docs/plan-format/. */

export const PLAN_FORMAT = "dia-lesson-plan";
export const PLAN_FORMAT_VERSION = 1;

const dayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "write dates as YYYY-MM-DD");

export const planFileItemSchema = z
  .object({
    kind: z.enum(PLAN_ITEM_KINDS).describe(
      "TOPIC, ACTIVITY, TEST, READ, REVIEW, WRITE, PREPARE, NOTE carry `text`. WORK (assigned), CHECK (checked in class) and DUE (handed in) name a piece of `work` instead.",
    ),
    text: z.string().optional().describe("What the line says. For every kind except WORK, CHECK and DUE."),
    work: z
      .string()
      .optional()
      .describe("The piece of work's title, the same wording each time it comes up. For WORK, CHECK and DUE."),
    scope: z
      .string()
      .nullable()
      .optional()
      .describe(
        "WORK: the problems or part assigned (`1, 3, 5, 9-21`, `3-37 odds, 39`, `#1-5`, `first half`). CHECK and DUE: leave out to mean everything assigned, or say which part.",
      ),
    notes: z.array(z.string()).optional().describe("Sub-lines under the line, such as how to check the work."),
    // Bookkeeping the Word and Excel extractors leave behind; read and ignored.
    _expected: z.number().nullable().optional(),
    _matched: z.boolean().optional(),
  })
  .strict();

export const planFileDaySchema = z
  .object({
    date: dayText.optional().describe("The calendar date. Use this, or `week` and `weekday`."),
    week: z.number().int().min(1).optional().describe("The school's instructional week number (the printed calendar's Week column)."),
    weekday: z.number().int().min(1).max(5).optional().describe("1 = Monday ... 5 = Friday."),
    noClass: z.string().nullable().optional().describe("Why the class does not meet on this lesson day, if it does not."),
    items: z.array(planFileItemSchema).describe("The day's lines, in the order they should read."),
  })
  .strict()
  .refine((day) => !!day.date || (day.week !== undefined && day.weekday !== undefined), {
    message: "a day needs a `date`, or a `week` and a `weekday`",
  });

export const planFileSchema = z
  .object({
    $schema: z.string().optional().describe("Lets an editor find the schema (docs/plan-format/lesson-plan.schema.json)."),
    format: z.literal(PLAN_FORMAT).optional(),
    version: z.literal(PLAN_FORMAT_VERSION).optional(),
    class: z.string().optional().describe("The class this plan is for (informational; the app loads it into the class you choose)."),
    teacher: z.string().optional(),
    schoolYear: z.string().optional().describe("For example 2026-2027."),
    source: z.string().optional().describe("Where the plan came from."),
    layout: z.string().optional().describe("Which extractor read it (physics, algebra, geometry), if one did."),
    notes: z.string().optional().describe("Free text for whoever edits the file."),
    days: z.array(planFileDaySchema),
  })
  .strict();

export type PlanFile = z.infer<typeof planFileSchema>;
export type PlanFileItem = z.infer<typeof planFileItemSchema>;

/// Reads text or an object as a plan file, or says in plain words what is wrong with it.
export function parsePlanFile(input: unknown): { file: PlanFile; errors: [] } | { file: null; errors: string[] } {
  const parsed = planFileSchema.safeParse(input);
  if (parsed.success) return { file: parsed.data, errors: [] };
  const errors = parsed.error.issues.slice(0, 25).map((issue) => {
    const path = issue.path
      .map((part, index) => (typeof part === "number" ? `[${part + 1}]` : index === 0 ? part : `.${part}`))
      .join("")
      .replace(/^days\[(\d+)\]/, "day $1")
      .replace(/\.items\[(\d+)\]/, ", line $1");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  if (parsed.error.issues.length > 25) errors.push(`...and ${parsed.error.issues.length - 25} more`);
  return { file: null, errors };
}

/* --- Checking a file against a calendar ----------------------------------------------------- */

export interface ReadyDay {
  date: string;
  noClass: string | null;
  items: ItemInput[];
}

export interface PlanReport {
  /// Lesson days that can be loaded, in date order.
  days: ReadyDay[];
  lines: number;
  /// Days that cannot be loaded, each with the reason; they are left out.
  skipped: string[];
  /// A problem list worth a second look: a number written twice or out of order.
  warnings: string[];
  /// A check or due line whose count disagrees with the one the source document wrote.
  mismatches: string[];
  /// Things worth knowing about the plan as a whole: work never checked, work never assigned.
  observations: string[];
}

const asInput = (item: PlanFileItem): ItemInput => ({
  kind: item.kind as PlanItemKind,
  text: item.text ?? null,
  scope: item.scope ?? null,
  notes: item.notes ?? [],
  work: item.work ?? null,
});

/// What loading `file` would do on `calendar` (the days of the school year as the calendar sees
/// them): which days it fills, which it cannot, and what is worth a second look. Changes nothing.
export function checkPlanFile(file: PlanFile, calendar: DayInfo[]): PlanReport {
  const byWeek = new Map(
    calendar.filter((d) => d.week && d.weekday >= 1 && d.weekday <= 5).map((d) => [`${d.week}:${d.weekday}`, d.date]),
  );
  const typeOf = new Map(calendar.map((d) => [d.date, d]));

  const report: PlanReport = { days: [], lines: 0, skipped: [], warnings: [], mismatches: [], observations: [] };
  const seen = new Set<string>();
  for (const day of file.days) {
    const label = day.date ?? `week ${day.week}, weekday ${day.weekday}`;
    const date = day.date ?? byWeek.get(`${day.week}:${day.weekday}`);
    if (!date) {
      report.skipped.push(`${label}: no such lesson day on the calendar`);
      continue;
    }
    if (seen.has(date)) {
      report.skipped.push(`${date}: listed more than once in the file (${label}); the first one is used`);
      continue;
    }
    const info = typeOf.get(date);
    const reason = info ? whyNoPlan(info) : "outside the school year";
    if (reason) {
      report.skipped.push(`${date}: ${reason}; its ${day.items.length} lines are skipped`);
      continue;
    }
    const items = day.items.map(asInput);
    try {
      cleanItems(items);
    } catch (error) {
      report.skipped.push(`${date}: ${(error as Error).message}`);
      continue;
    }
    seen.add(date);
    report.days.push({ date, noClass: day.noClass?.trim() || null, items });
  }
  report.days.sort((a, b) => a.date.localeCompare(b.date));

  // What each piece of work was assigned in all, for sizing a check or due line.
  const assigned = new Map<string, (string | null)[]>();
  const checked = new Set<string>();
  const sourceItems = new Map<string, PlanFileItem[]>();
  for (const day of file.days) {
    const date = day.date ?? byWeek.get(`${day.week}:${day.weekday}`);
    if (date) sourceItems.set(date, day.items);
  }
  for (const day of report.days) {
    for (const item of day.items) {
      if (item.kind === "WORK" && item.work) assigned.set(item.work, [...(assigned.get(item.work) ?? []), item.scope ?? null]);
      if ((item.kind === "CHECK" || item.kind === "DUE") && item.work) checked.add(item.work);
    }
  }

  for (const day of report.days) {
    const original = sourceItems.get(day.date) ?? [];
    day.items.forEach((item, index) => {
      report.lines++;
      const source = original[index];
      for (const w of item.scope ? problemListWarnings(item.scope) : []) {
        report.warnings.push(`${day.date} ${item.work ?? ""}: ${w}`.replace(/\s+:/, ":"));
      }
      if (isWorkKind(item.kind) && item.text) report.warnings.push(`${day.date}: a ${item.kind} line has \`text\`, which is ignored; name the work in \`work\``);
      if (!isWorkKind(item.kind) && item.work) report.warnings.push(`${day.date}: a ${item.kind} line has \`work\`, which is ignored; it belongs in \`text\``);
      if (!isWorkKind(item.kind) && item.scope) report.warnings.push(`${day.date}: a ${item.kind} line has \`scope\`, which is ignored`);
      const expected = source?._expected;
      if ((item.kind === "CHECK" || item.kind === "DUE") && expected) {
        const size = itemSize({ kind: item.kind, scope: item.scope ?? null }, assigned.get(item.work ?? "") ?? []);
        if (size.count !== expected) {
          report.mismatches.push(
            `${day.date} ${item.kind} "${item.work}": the document says ${expected}, the plan adds up to ${size.count ?? "no count"}`,
          );
        }
      }
    });
  }

  for (const title of assigned.keys()) {
    if (!checked.has(title)) report.observations.push(`"${title}" is assigned but never checked or due, so it has no due day`);
  }
  for (const title of checked) {
    if (!assigned.has(title)) report.observations.push(`"${title}" is checked or due but never assigned in this file (fine if an earlier plan assigned it)`);
  }
  return report;
}

/* --- Writing a file from the app's plan ----------------------------------------------------- */

export interface PlanFileMeta {
  className: string;
  teacher?: string;
  schoolYear?: string;
  source?: string;
}

/// A class's plan, as a file: every lesson day that has lines or a "no class" reason, with its
/// date and its week and weekday (the date wins when the file is loaded again).
export function buildPlanFile(days: PlanDayView[], meta: PlanFileMeta): PlanFile {
  return {
    format: PLAN_FORMAT,
    version: PLAN_FORMAT_VERSION,
    class: meta.className,
    ...(meta.teacher ? { teacher: meta.teacher } : {}),
    ...(meta.schoolYear ? { schoolYear: meta.schoolYear } : {}),
    source: meta.source ?? "Exported from the gradebook",
    days: days
      .filter((d) => d.weekday >= 1 && d.weekday <= 5 && isLessonDay(d.type) && (d.items.length > 0 || d.noClass))
      .map((d) => ({
        date: d.date,
        ...(d.week ? { week: d.week } : {}),
        weekday: d.weekday,
        noClass: d.noClass,
        items: d.items.map((item) =>
          isWorkKind(item.kind)
            ? { kind: item.kind, work: item.work?.title ?? "", scope: item.scope, notes: item.notes }
            : { kind: item.kind, text: item.text, notes: item.notes },
        ),
      })),
  };
}
