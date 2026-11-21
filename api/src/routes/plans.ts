import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { requireSection, requireStaff } from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";
import { addDays } from "../lib/calendar.js";
import { parseDay } from "../lib/attendance.js";
import { PLAN_ITEM_KINDS, cleanTitle } from "../lib/plans.js";
import { listWork, loadPlan, savePlanDay } from "../lib/planDb.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD");
const kind = z.enum(PLAN_ITEM_KINDS);

const itemSchema = z.object({
  id: z.string(),
  kind,
  text: z.string(),
  scope: z.string().nullable(),
  notes: z.array(z.string()),
  work: z.object({ id: z.string(), title: z.string() }).nullable(),
  shown: z.string().nullable(),
  count: z.number().nullable(),
  warnings: z.array(z.string()),
});

const daySchema = z.object({
  date: z.string(),
  weekday: z.number(),
  type: z.enum(["CAMPUS", "HOMESCHOOL", "CLOSED", "SPECIAL_EVENT", "NO_SCHOOL"]),
  name: z.string().nullable(),
  week: z.number().nullable(),
  noClass: z.string().nullable(),
  items: z.array(itemSchema),
});

const workSchema = z.object({
  id: z.string(),
  title: z.string(),
  count: z.number().nullable(),
  shown: z.string().nullable(),
  assignedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  uses: z.number(),
});

/// A range the plan screen will ask for at once: a few weeks, or a whole year for a loader.
const MAX_RANGE_DAYS = 420;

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
        response: { 200: z.object({ days: z.array(daySchema) }), 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { from, to } = request.query;
      parseDay(from);
      parseDay(to);
      if (to < from) throw badRequest("`to` has to be on or after `from`");
      if (addDays(from, MAX_RANGE_DAYS) < to) throw badRequest(`Ask for at most ${MAX_RANGE_DAYS} days at a time`);
      await requireSection(request.caller, request.params.id);
      return { days: await loadPlan(request.caller.schoolId, request.params.id, from, to) };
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
        response: { 200: daySchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { id: sectionId, date } = request.params;
      parseDay(date);
      await requireSection(request.caller, sectionId, { write: true });
      await prisma.$transaction((tx) => savePlanDay(tx, request.caller.schoolId, sectionId, date, request.body));
      const [saved] = await loadPlan(request.caller.schoolId, sectionId, date, date);
      return saved!;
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

  app.patch(
    "/classes/:id/plan/work/:workId",
    {
      schema: {
        tags: ["plans"],
        summary: "Rename a work set everywhere it appears",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ workId: z.string().uuid() }),
        body: z.object({ title: z.string().min(1) }),
        response: { 200: workSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      await requireSection(request.caller, request.params.id, { write: true });
      const title = cleanTitle(request.body.title);
      if (!title || title.length > 200) throw badRequest("Give it a name of up to 200 characters");
      const found = await prisma.planWork.findFirst({
        where: { id: request.params.workId, sectionId: request.params.id },
      });
      if (!found) throw notFound("Work");
      await prisma.planWork.update({ where: { id: found.id }, data: { title } });
      const work = (await listWork(request.params.id)).find((w) => w.id === found.id);
      return work!;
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
