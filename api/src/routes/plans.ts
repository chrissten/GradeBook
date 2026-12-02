import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { requireSection, requireStaff, sectionIdsForTeacher, worksOnSection } from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";
import { addDays, weekStart } from "../lib/calendar.js";
import { parseDay, todayIn } from "../lib/attendance.js";
import { PLAN_ITEM_KINDS } from "../lib/plans.js";
import { editWork, listWork, loadPlan, savePlanDay, workLines } from "../lib/planDb.js";
import { syncPlanGradebooks } from "../lib/planGradebook.js";
import { buildPlanFile, parsePlanFile } from "../lib/planFile.js";
import { importPlanFile } from "../lib/planImport.js";
import { recordPublished, runPlanChangeNotices, trackPlanChanges } from "../lib/planAlerts.js";
import {
  awaitingPublication,
  forFamilies,
  publishedWeekStarts,
  setPublication,
  withPublication,
} from "../lib/planPublication.js";
import { DOCX_MIME, planFileName, planToDocx, planWeeks } from "../lib/planDocx.js";
import { teacherName } from "../lib/teacherName.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD");
const kind = z.enum(PLAN_ITEM_KINDS);

const itemSchema = z.object({
  id: z.string(),
  kind,
  text: z.string(),
  scope: z.string().nullable(),
  notes: z.array(z.string()),
  /// `code` is the assignment ID, sent to the class's teachers and administrators only.
  work: z.object({ id: z.string(), title: z.string(), code: z.string().nullable() }).nullable(),
  shown: z.string().nullable(),
  count: z.number().nullable(),
  warnings: z.array(z.string()),
});

export const planDaySchema = z.object({
  date: z.string(),
  weekday: z.number(),
  type: z.enum(["CAMPUS", "HOMESCHOOL", "CLOSED", "SPECIAL_EVENT", "NO_SCHOOL"]),
  name: z.string().nullable(),
  week: z.number().nullable(),
  noClass: z.string().nullable(),
  /// Whether families can see this day's week. A draft week is read by the class's teachers and
  /// administrators only; to a family it comes back with no lines.
  published: z.boolean(),
  items: z.array(itemSchema),
});

const workSchema = z.object({
  id: z.string(),
  title: z.string(),
  /// The assignment ID, such as 2627_Alg2_5.1_Exercises.
  code: z.string().nullable(),
  count: z.number().nullable(),
  shown: z.string().nullable(),
  assignedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  uses: z.number(),
});

const workAssignmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  gradebookId: z.string(),
  gradebookName: z.string(),
  termName: z.string().nullable(),
});

const importResultSchema = z.object({
  /// False for a preview; true once the days are written.
  written: z.boolean(),
  /// How many lesson days the file fills, and how many lines are on them.
  dayCount: z.number(),
  lines: z.number(),
  firstDate: z.string().nullable(),
  lastDate: z.string().nullable(),
  skipped: z.array(z.string()),
  warnings: z.array(z.string()),
  mismatches: z.array(z.string()),
  observations: z.array(z.string()),
  /// How many of the days are in weeks families can already see, so loading changes what they read.
  publishedDays: z.number(),
  /// After a write: how many days and pieces of work the class has in all.
  plannedDays: z.number().nullable(),
  works: z.number().nullable(),
});

const workLineSchema = z.object({
  id: z.string(),
  date: z.string(),
  kind,
  scope: z.string().nullable(),
  shown: z.string().nullable(),
  count: z.number().nullable(),
  warnings: z.array(z.string()),
});

/// A range the plan screen will ask for at once: a few weeks, or a whole year for a loader.
const MAX_RANGE_DAYS = 420;

function checkRange(from: string, to: string) {
  parseDay(from);
  parseDay(to);
  if (to < from) throw badRequest("`to` has to be on or after `from`");
  if (addDays(from, MAX_RANGE_DAYS) < to) throw badRequest(`Ask for at most ${MAX_RANGE_DAYS} days at a time`);
}

/// What a teacher starts with in their snippet list; after that it is theirs to change.
export const DEFAULT_SNIPPETS = [
  "Check your answers and make corrections. Contact your teacher if you still need help.",
  "Take notes for class discussion and make flashcards.",
  "Work each example again without looking at any notes. Make corrections, identify errors and contact your teacher if these problems are still difficult.",
  "No checking at home: we will discuss it in class.",
];

/// Lesson plans: what each class does on each lesson day, laid against the school calendar.
/// Whoever can see a class can read its plan (its teachers, an administrator, a family with
/// a child in it); only its teachers and administrators change it.
export const planRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  /// A saved plan is the truth, so a gradebook that follows it must not be able to fail the
  /// save. A failed sync is logged, and "sync" on the gradebook catches it up.
  async function syncGradebooks(sectionId: string) {
    try {
      await syncPlanGradebooks(sectionId);
    } catch (error) {
      app.log.error({ err: error, sectionId }, "could not bring the gradebook into line with the plan");
    }
  }

  /// A plan as its reader may see it: all of it, drafts included, for an administrator and for the
  /// class's own teachers; the published weeks only for anyone else with access to the class (a
  /// parent, a student, or a teacher who is only a parent here).
  async function readable(
    caller: Parameters<typeof worksOnSection>[0],
    section: Parameters<typeof worksOnSection>[1] & { id: string },
    days: Awaited<ReturnType<typeof loadPlan>>,
    from: string,
    to: string,
  ) {
    const marked = withPublication(days, await publishedWeekStarts(section.id, from, to));
    return worksOnSection(caller, section) ? marked : forFamilies(marked);
  }

  app.get(
    "/classes/:id/plan",
    {
      schema: {
        tags: ["plans"],
        summary: "A class's plan, day by day, from `from` to `to`",
        description:
          "Every date in the range with what the school calendar says it is (on campus, homeschool, closed, ...) and the lines planned for it. Sizes (`count`) are worked out from the problem lists: a check or due date adds up what the work set was assigned.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ from: day, to: day }),
        response: { 200: z.object({ days: z.array(planDaySchema) }), 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { from, to } = request.query;
      checkRange(from, to);
      const section = await requireSection(request.caller, request.params.id);
      const days = await loadPlan(request.caller.schoolId, section.id, from, to, {
        codes: worksOnSection(request.caller, section),
      });
      return { days: await readable(request.caller, section, days, from, to) };
    },
  );

  app.get(
    "/classes/:id/plan/export.docx",
    {
      schema: {
        tags: ["plans"],
        summary: "A class's plan as a Word document, for students and families",
        description:
          "One page per week, Monday to Friday, laid against the school calendar, with counts worked out as on the plan screen. The range is widened to whole weeks. A week with no lesson day, or nothing planned in it yet, is left out; if nothing is left, the answer is a 400. Readable by anyone who can read the class's plan. A teacher's or administrator's copy shows each piece of work's assignment ID after its name; pass `ids=0` to leave them off a copy to hand out. Anyone else never gets them.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ from: day, to: day, ids: z.enum(["0", "1"]).optional() }),
        produces: [DOCX_MIME],
      },
    },
    async (request, reply) => {
      const { from, to } = request.query;
      checkRange(from, to);
      const section = await requireSection(request.caller, request.params.id);
      // IDs are for teachers: the copy a family downloads never has them, whatever it asks for.
      const showCodes = worksOnSection(request.caller, section) && request.query.ids !== "0";

      // Whole weeks, Sunday to Saturday, so a week is never handed out with days missing.
      const first = weekStart(from);
      const last = addDays(weekStart(to), 6);
      const [school, loaded, teachers] = await Promise.all([
        prisma.school.findUniqueOrThrow({ where: { id: request.caller.schoolId }, select: { name: true, timezone: true } }),
        loadPlan(request.caller.schoolId, section.id, first, last, { codes: showCodes }),
        prisma.sectionTeacher.findMany({
          where: { sectionId: section.id },
          include: { teacher: { select: { firstName: true, lastName: true, honorific: true } } },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        }),
      ]);

      const days = await readable(request.caller, section, loaded, first, last);
      if (planWeeks(days).length === 0) {
        throw badRequest(
          worksOnSection(request.caller, section)
            ? `Nothing is planned between ${from} and ${to} yet`
            : `Nothing is published between ${from} and ${to} yet`,
        );
      }
      const doc = await planToDocx({
        schoolName: school.name,
        className: section.name,
        teachers: teachers.map((t) => teacherName(t.teacher)),
        asOf: todayIn(school.timezone),
        days,
        showCodes,
      });

      return reply
        .header("content-type", DOCX_MIME)
        .header(
          "content-disposition",
          `attachment; filename="${planFileName(section.name, addDays(first, 1), addDays(last, -1))}"`,
        )
        .send(doc.buffer);
    },
  );

  app.get(
    "/classes/:id/plan/export.json",
    {
      schema: {
        tags: ["plans"],
        summary: "A class's plan as a plan file (JSON), to edit outside the app and load back",
        description:
          "The lesson plan file format (docs/plan-format/): every lesson day in the range that has lines or a \"no class\" reason, with its date, week and weekday. The same file can be loaded back into any class with `POST /classes/:id/plan/import`. Readable by anyone who can read the class's plan.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ from: day, to: day }),
        produces: ["application/json"],
      },
    },
    async (request, reply) => {
      const { from, to } = request.query;
      checkRange(from, to);
      const section = await requireSection(request.caller, request.params.id);
      const [loaded, teachers, year] = await Promise.all([
        loadPlan(request.caller.schoolId, section.id, from, to),
        prisma.sectionTeacher.findMany({
          where: { sectionId: section.id },
          include: { teacher: { select: { firstName: true, lastName: true, honorific: true } } },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        }),
        prisma.schoolYear.findFirst({
          where: { schoolId: request.caller.schoolId, firstDay: { lte: parseDay(to) }, lastDay: { gte: parseDay(from) } },
          select: { name: true },
        }),
      ]);
      const days = await readable(request.caller, section, loaded, from, to);
      const file = buildPlanFile(days, {
        className: section.name,
        teacher: teachers.map((t) => teacherName(t.teacher)).join(", ") || undefined,
        schoolYear: year?.name,
      });
      if (file.days.length === 0) {
        throw badRequest(
          worksOnSection(request.caller, section)
            ? `Nothing is planned between ${from} and ${to} yet`
            : `Nothing is published between ${from} and ${to} yet`,
        );
      }

      return reply
        .header("content-type", "application/json; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="${planFileName(section.name, from, to).replace(/\.docx$/, ".plan.json")}"`,
        )
        .send(JSON.stringify(file, null, 2) + "\n");
    },
  );

  app.post(
    "/classes/:id/plan/import",
    {
      schema: {
        tags: ["plans"],
        summary: "Load a plan file into a class, or preview what loading it would do",
        description:
          "`file` is a lesson plan file (docs/plan-format/). With `write` false (the default) nothing changes and the answer says which days it fills, which it cannot (a closure, a week that is not on the calendar), and what is worth a second look. With `write` true it replaces each day the file names, all of them or none, and leaves every other day alone. Only the class's teachers and administrators.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ file: z.unknown(), write: z.boolean().default(false) }),
        response: { 200: importResultSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { id: sectionId } = request.params;
      await requireSection(request.caller, sectionId, { write: true });
      const parsed = parsePlanFile(request.body.file);
      if (!parsed.file) throw badRequest(`That is not a lesson plan file. ${parsed.errors.join("; ")}`);

      const result = request.body.write
        ? await trackPlanChanges(request.log, sectionId, () =>
            importPlanFile(request.caller.schoolId, sectionId, parsed.file!, true),
          )
        : await importPlanFile(request.caller.schoolId, sectionId, parsed.file, false);
      if (result.written) await syncGradebooks(sectionId);
      return {
        written: result.written,
        dayCount: result.days.length,
        lines: result.lines,
        firstDate: result.days[0]?.date ?? null,
        lastDate: result.days[result.days.length - 1]?.date ?? null,
        skipped: result.skipped,
        warnings: result.warnings,
        mismatches: result.mismatches,
        observations: result.observations,
        publishedDays: result.publishedDays,
        plannedDays: result.plannedDays,
        works: result.works,
      };
    },
  );

  app.post(
    "/classes/:id/plan/publication",
    {
      schema: {
        tags: ["plans"],
        summary: "Publish weeks of a class's plan to families, or take them back",
        description:
          "Every week touching `from` to `to` (at most 60 weeks). A week is a draft until it is published: its teachers and administrators read it, a family does not. Only a week with something planned can be published. Edits to a published week are live. The class's teachers and administrators can publish.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ from: day, to: day, published: z.boolean() }),
        response: { 200: z.object({ changed: z.number() }), 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { from, to, published } = request.body;
      if (to < from) throw badRequest("`to` has to be on or after `from`");
      parseDay(from);
      parseDay(to);
      await requireSection(request.caller, request.params.id, { write: true });
      const before = await publishedWeekStarts(request.params.id, from, to);
      const changed = await setPublication(request.params.id, from, to, published, request.caller.id);
      // Families are told about weeks that were not readable and now are; withdrawing says nothing.
      if (published) {
        const after = await publishedWeekStarts(request.params.id, from, to);
        await recordPublished(request.params.id, [...after].filter((w) => !before.has(w)).sort());
      }
      // Assignments the plan made follow the plan's publication: out when their week is, held back when it is not.
      await syncGradebooks(request.params.id);
      return { changed };
    },
  );

  app.post(
    "/classes/:id/plan/notify",
    {
      schema: {
        tags: ["plans"],
        summary: "Tell families about this class's plan changes now, without waiting for the quiet period",
        description:
          "Publishing a week or editing a published one records the change; a sweep tells each family and student once the class has been quiet for ten minutes, so a dozen saves are one message. This sends whatever is waiting for this class straight away. The class's teachers and administrators.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({ classes: z.number(), notificationsCreated: z.number(), emailsSent: z.number() }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      await requireSection(request.caller, request.params.id, { write: true });
      return runPlanChangeNotices(request.log, { sectionId: request.params.id, quietMinutes: 0 });
    },
  );

  app.get(
    "/plans/awaiting",
    {
      schema: {
        tags: ["plans"],
        summary: "Classes whose plan has weeks still to publish",
        description:
          "From the current week on: for an administrator every class in the school, for a teacher their own. This is how a proposed plan is found before it goes out to families.",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            classes: z.array(
              z.object({
                classId: z.string(),
                className: z.string(),
                teachers: z.array(z.string()),
                draftWeeks: z.number(),
                firstWeek: z.string(),
                lastWeek: z.string(),
                publishedWeeks: z.number(),
              }),
            ),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const school = await prisma.school.findUniqueOrThrow({
        where: { id: request.caller.schoolId },
        select: { timezone: true },
      });
      const sectionIds = request.caller.role === "ADMIN" ? null : await sectionIdsForTeacher(request.caller.id);
      return {
        classes: await awaitingPublication(request.caller.schoolId, sectionIds, todayIn(school.timezone)),
      };
    },
  );

  app.put(
    "/classes/:id/plan/days/:date",
    {
      schema: {
        tags: ["plans"],
        summary: "Replace a class's plan for one day",
        description:
          "All of the day's lines at once. WORK, CHECK and DUE lines name a work set by `work` (its title): found in the class, or made. Only a lesson day on the school calendar takes a plan. Sending no lines and no `noClass` clears the day.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ date: day }),
        body: z.object({
          noClass: z.string().nullable().optional(),
          items: z
            .array(
              z.object({
                kind,
                text: z.string().nullable().optional(),
                scope: z.string().nullable().optional(),
                notes: z.array(z.string()).nullable().optional(),
                work: z.string().nullable().optional(),
              }),
            )
            .max(200),
        }),
        response: { 200: planDaySchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { id: sectionId, date } = request.params;
      parseDay(date);
      await requireSection(request.caller, sectionId, { write: true });
      await trackPlanChanges(request.log, sectionId, () =>
        prisma.$transaction((tx) => savePlanDay(tx, request.caller.schoolId, sectionId, date, request.body)),
      );
      await syncGradebooks(sectionId);
      const [saved] = await loadPlan(request.caller.schoolId, sectionId, date, date, { codes: true });
      return withPublication([saved!], await publishedWeekStarts(sectionId, date, date))[0]!;
    },
  );

  app.get(
    "/classes/:id/plan/work",
    {
      schema: {
        tags: ["plans"],
        summary: "The class's work sets, with what each adds up to",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: z.object({ work: z.array(workSchema) }), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      await requireSection(request.caller, request.params.id);
      return { work: await listWork(request.params.id) };
    },
  );

  const workWithLines = z.object({
    work: workSchema,
    lines: z.array(workLineSchema),
    /// The gradebook assignments a gradebook that follows the plan made from this work.
    assignments: z.array(workAssignmentSchema),
  });

  async function readWork(sectionId: string, workId: string) {
    const [work, lines] = await Promise.all([listWork(sectionId), workLines(sectionId, workId)]);
    const found = work.find((w) => w.id === workId);
    if (!found || !lines) throw notFound("Work");
    const made = await prisma.assignment.findMany({
      where: { planKey: `work:${workId}`, gradebook: { sectionId } },
      select: { id: true, name: true, status: true, gradebook: { select: { id: true, name: true, term: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    });
    const assignments = made.map((a) => ({
      id: a.id,
      name: a.name,
      status: a.status,
      gradebookId: a.gradebook.id,
      gradebookName: a.gradebook.name,
      termName: a.gradebook.term?.name ?? null,
    }));
    return { work: found, lines, assignments };
  }

  app.get(
    "/classes/:id/plan/work/:workId",
    {
      schema: {
        tags: ["plans"],
        summary: "One work set and every line that mentions it",
        description: "Where it is assigned, checked and due, in date order, with the problems typed on each.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ workId: z.string().uuid() }),
        response: { 200: workWithLines, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      await requireSection(request.caller, request.params.id);
      return readWork(request.params.id, request.params.workId);
    },
  );

  app.patch(
    "/classes/:id/plan/work/:workId",
    {
      schema: {
        tags: ["plans"],
        summary: "Change a work set and the plan lines that mention it",
        description:
          "`title` renames it everywhere it appears. `code` changes its assignment ID (letters, digits, dots, dashes and underscores; unique in the class); work already filed under the old ID is not moved. `lines` changes lines of this work by id: new problems (`scope`; a blank scope on a check or due line means everything assigned) and/or another day (`date`, a lesson day on the school calendar; the line goes to the end of that day). `add` puts a new assigned (WORK), check or due line on a day. All of it or none.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ workId: z.string().uuid() }),
        body: z
          .object({
            title: z.string().min(1).optional(),
            code: z.string().max(80).optional(),
            lines: z
              .array(z.object({ id: z.string().uuid(), scope: z.string().nullable().optional(), date: day.optional() }))
              .max(500)
              .optional(),
            add: z
              .array(z.object({ kind: z.enum(["WORK", "CHECK", "DUE"]), date: day, scope: z.string().nullable().optional() }))
              .max(20)
              .optional(),
          })
          .refine(
            (body) =>
              body.title !== undefined || body.code !== undefined || body.lines !== undefined || body.add !== undefined,
            "Nothing to change",
          ),
        response: { 200: workWithLines, 400: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const { id: sectionId, workId } = request.params;
      await requireSection(request.caller, sectionId, { write: true });
      const found = await prisma.planWork.findFirst({ where: { id: workId, sectionId } });
      if (!found) throw notFound("Work");
      await trackPlanChanges(request.log, sectionId, () => editWork(request.caller.schoolId, sectionId, workId, request.body));
      await syncGradebooks(sectionId);
      return readWork(sectionId, workId);
    },
  );

  app.get(
    "/plan/snippets",
    {
      schema: {
        tags: ["plans"],
        summary: "The caller's saved sentences for plan notes",
        description:
          "A teacher starts with a few of the school's usual ones, added the first time the list is read. A list emptied out starts over from them.",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ snippets: z.array(z.string()) }), 403: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const userId = request.caller.id;
      let rows = await prisma.planSnippet.findMany({ where: { userId }, orderBy: { sortOrder: "asc" } });
      if (rows.length === 0) {
        await prisma.planSnippet.createMany({
          data: DEFAULT_SNIPPETS.map((text, sortOrder) => ({ userId, text, sortOrder })),
        });
        rows = await prisma.planSnippet.findMany({ where: { userId }, orderBy: { sortOrder: "asc" } });
      }
      return { snippets: rows.map((r) => r.text) };
    },
  );

  app.put(
    "/plan/snippets",
    {
      schema: {
        tags: ["plans"],
        summary: "Replace the caller's saved sentences",
        security: [{ bearerAuth: [] }],
        body: z.object({ snippets: z.array(z.string().max(500)).max(50) }),
        response: { 200: z.object({ snippets: z.array(z.string()) }), 403: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const userId = request.caller.id;
      const snippets = [...new Set(request.body.snippets.map((s) => s.trim()).filter(Boolean))];
      await prisma.$transaction([
        prisma.planSnippet.deleteMany({ where: { userId } }),
        prisma.planSnippet.createMany({ data: snippets.map((text, sortOrder) => ({ userId, text, sortOrder })) }),
      ]);
      return { snippets };
    },
  );
};
