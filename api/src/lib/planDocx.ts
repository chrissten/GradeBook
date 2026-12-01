import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { isLessonDay, weekStart, type DayType } from "./calendar.js";
import type { PlanDayView, PlanItemView } from "./planDb.js";
import { PLAN_KIND_LABELS, isWorkKind } from "./plans.js";

/* A class's lesson plan as a Word document, for handing to students and families.

   One page per week, a table of Monday to Friday laid out the way the school's own plans
   are, each day headed with its date and whether it is on campus or at home. It is built
   from the same data the plan screen reads (`loadPlan`), so a line says in Word exactly
   what it says on screen, counts included, and this file touches no database. */

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface PlanExportInput {
  schoolName: string;
  className: string;
  teachers: string[];
  /// The day the document was made (YYYY-MM-DD). A plan changes, so a copy says when it was true.
  asOf: string;
  /// Every date the plan screen would show, in order, as from `loadPlan`.
  days: PlanDayView[];
  /// Put each piece of work's assignment ID after its name. For a teacher's copy; the copy handed
  /// to students and families leaves them off so they are not confused by them.
  showCodes?: boolean;
}

export interface PlanWeek {
  /// The Sunday the week starts on.
  start: string;
  /// The instructional week (the printed calendar's "Week" column).
  week: number | null;
  /// Monday to Friday, as many as the range held.
  days: PlanDayView[];
}

/// The weeks worth handing out: Monday to Friday of each week that has a lesson day and
/// something planned. A week of closures, or one nobody has planned yet, is left out.
export function planWeeks(days: PlanDayView[]): PlanWeek[] {
  const byStart = new Map<string, PlanDayView[]>();
  for (const day of days) {
    if (day.weekday < 1 || day.weekday > 5) continue;
    const start = weekStart(day.date);
    byStart.set(start, [...(byStart.get(start) ?? []), day]);
  }
  return [...byStart.entries()]
    .map(([start, weekDays]) => ({ start, week: weekDays.find((d) => d.week)?.week ?? null, days: weekDays }))
    .filter(
      (w) =>
        w.days.some((d) => isLessonDay(d.type)) && w.days.some((d) => d.items.length > 0 || d.noClass),
    );
}

export interface ItemLine {
  label: string;
  title: string;
  /// The problems as typed, shown after the title. Not shown for a check or due line that has a count.
  scope: string | null;
  /// "27 exercises", or "".
  size: string;
  notes: string[];
}

/// A line as the plan screen reads it: what it is, what it is about, how big it is.
export function describeItem(item: PlanItemView): ItemLine {
  const work = isWorkKind(item.kind);
  const size = item.count === null ? "" : `${item.count} ${item.count === 1 ? "exercise" : "exercises"}`;
  const showScope = item.kind === "WORK" || (work && !size);
  return {
    label: PLAN_KIND_LABELS[item.kind],
    title: work ? (item.work?.title ?? "") : item.text,
    scope: showScope && item.scope ? item.scope : null,
    size,
    notes: item.notes,
  };
}

/* --- Wording and colours ---------------------------------------------------------- */

const SHADE: Record<DayType, string> = {
  CAMPUS: "D9EAD3",
  HOMESCHOOL: "C9DAF8",
  CLOSED: "EA9999",
  SPECIAL_EVENT: "FFE599",
  NO_SCHOOL: "D9D9D9",
};

export function dayTypeLabel(day: { type: DayType; name: string | null }): string {
  switch (day.type) {
    case "CAMPUS":
      return "On campus";
    case "HOMESCHOOL":
      return "At home";
    case "CLOSED":
      return day.name ? `Closed: ${day.name}` : "Closed";
    case "SPECIAL_EVENT":
      return day.name ?? "Teacher training day";
    default:
      return "No school";
  }
}

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(at(day));

/// "Sep 21 – 25, 2026", or "Sep 28 – Oct 2, 2026" across a month.
export function weekRange(first: string, last: string): string {
  if (first === last) return format(first, { month: "short", day: "numeric", year: "numeric" });
  const year = format(last, { year: "numeric" });
  const from = format(first, { month: "short", day: "numeric" });
  const sameMonth = format(first, { month: "short" }) === format(last, { month: "short" });
  const to = format(last, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" });
  return `${from} – ${to}, ${year}`;
}

export const longDate = (day: string) => format(day, { month: "short", day: "numeric", year: "numeric" });

/// A safe, recognisable download name: "Geometry-lesson-plan-2026-09-21-to-2026-09-25.docx".
export function planFileName(className: string, from: string, to: string): string {
  const stem = className.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "Class";
  return `${stem}-lesson-plan-${from}-to-${to}.docx`;
}

/* --- The document ------------------------------------------------------------------ */

const INK = "1F2933";
const MUTED = "5F6B76";
const HEADING = "0B3D3D";
const RULE = "BFBFBF";
const PAGE_WIDTH = 15840 - 2 * 720; // US Letter, landscape, half-inch margins, in twentieths of a point

const border = { style: BorderStyle.SINGLE, size: 4, color: RULE };
const borders = { top: border, bottom: border, left: border, right: border };

function itemParagraphs(item: PlanItemView, showCodes: boolean): Paragraph[] {
  const line = describeItem(item);
  const runs = [new TextRun({ text: `${line.label}: `, bold: true }), new TextRun(line.title)];
  if (line.scope) runs.push(new TextRun({ text: ` — ${line.scope}`, color: MUTED }));
  if (line.size) runs.push(new TextRun({ text: ` (${line.size})`, color: MUTED }));
  if (showCodes && item.work?.code) runs.push(new TextRun({ text: `  [${item.work.code}]`, color: MUTED, size: 18 }));
  return [
    new Paragraph({ children: runs, spacing: { before: 60, after: 30 } }),
    ...line.notes.map(
      (note) =>
        new Paragraph({
          children: [new TextRun({ text: note, italics: true, color: MUTED, size: 20 })],
          indent: { left: 140 },
          spacing: { after: 30 },
        }),
    ),
  ];
}

function dayCells(day: PlanDayView, width: number, showCodes: boolean): { head: TableCell; body: TableCell } {
  const head = new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    shading: { type: ShadingType.CLEAR, fill: SHADE[day.type], color: "auto" },
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    children: [
      new Paragraph({
        children: [
          new TextRun({ text: format(day.date, { weekday: "long" }), bold: true }),
          new TextRun({ text: `  ${format(day.date, { month: "short", day: "numeric" })}`, color: INK }),
        ],
      }),
      new Paragraph({ children: [new TextRun({ text: dayTypeLabel(day), size: 20 })] }),
    ],
  });

  const children: Paragraph[] = [];
  if (day.noClass) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: `No class: ${day.noClass}`, bold: true })],
        spacing: { before: 40, after: 40 },
      }),
    );
  }
  for (const item of day.items) children.push(...itemParagraphs(item, showCodes));
  if (children.length === 0) children.push(new Paragraph({ children: [] }));

  const body = new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    verticalAlign: VerticalAlign.TOP,
    margins: { top: 60, bottom: 120, left: 120, right: 120 },
    children,
  });
  return { head, body };
}

function weekBlock(input: PlanExportInput, week: PlanWeek, first: boolean): (Paragraph | Table)[] {
  const last = week.days[week.days.length - 1]!.date;
  const heading = week.week ? `${input.className} — Week ${week.week}` : input.className;
  const teacher =
    input.teachers.length === 0
      ? ""
      : `  ·  ${input.teachers.length === 1 ? "Teacher" : "Teachers"}: ${input.teachers.join(", ")}`;

  const width = Math.floor(PAGE_WIDTH / week.days.length);
  const cells = week.days.map((day) => dayCells(day, width, input.showCodes === true));
  return [
    new Paragraph({
      children: [new TextRun({ text: heading, bold: true, size: 40, font: "Cambria", color: HEADING })],
      pageBreakBefore: !first,
      spacing: { after: 40 },
    }),
    new Paragraph({
      children: [new TextRun({ text: weekRange(week.days[0]!.date, last) + teacher, color: MUTED, size: 24 })],
      spacing: { after: 160 },
    }),
    new Table({
      width: { size: width * week.days.length, type: WidthType.DXA },
      columnWidths: week.days.map(() => width),
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: cells.map((c) => c.head) }),
        new TableRow({ children: cells.map((c) => c.body) }),
      ],
    }),
  ];
}

/// The plan as a .docx. Throws if nothing in `days` is worth handing out.
export async function planToDocx(input: PlanExportInput): Promise<{ buffer: Buffer; weeks: number }> {
  const weeks = planWeeks(input.days);
  if (weeks.length === 0) throw new Error("Nothing is planned in that range");

  const children = weeks.flatMap((week, index) => weekBlock(input, week, index === 0));
  const document = new Document({
    creator: input.schoolName,
    title: `${input.className} lesson plan`,
    description: `Lesson plan for ${input.className}, as of ${longDate(input.asOf)}`,
    styles: { default: { document: { run: { font: "Calibri", size: 22, color: INK } } } },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840, orientation: PageOrientation.LANDSCAPE },
            margin: { top: 720, right: 720, bottom: 720, left: 720, header: 360, footer: 360 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                children: [new TextRun({ text: input.schoolName, color: MUTED, size: 17, smallCaps: true })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    color: MUTED,
                    size: 17,
                    children: [`${input.showCodes ? "Teacher copy, assignment IDs in [brackets]  ·  " : ""}Lesson plan as of ${longDate(input.asOf)}  ·  Page `, PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return { buffer: await Packer.toBuffer(document), weeks: weeks.length };
}
