import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { CalendarEntry, Prisma, SchoolYear } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { requireAdmin } from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";
import { formatDay, parseDay } from "../lib/attendance.js";
import {
  addDays,
  checkEntry,
  checkYear,
  daysBetween,
  normalizeWeekdays,
  summarizeYear,
  type EntryKind,
} from "../lib/calendar.js";
import { toYearData } from "../lib/calendarDb.js";
import { dia2026YearData } from "../lib/diaCalendar.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD");
const kind = z.enum(["CLOSED", "SPECIAL_EVENT"]);
const weekdays = z.array(z.number().int().min(1).max(5)).max(5);

const entrySchema = z.object({
  id: z.string(),
  kind,
  name: z.string(),
  note: z.string().nullable(),
  startDate: z.string(),
  endDate: z.string(),
});

const summarySchema = z.object({
  campusDays: z.number(),
  homeschoolDays: z.number(),
  closedDays: z.number(),
  specialEvents: z.number(),
  weeks: z.number(),
});

const yearSchema = z.object({
  id: z.string(),
  name: z.string(),
  firstDay: z.string(),
  lastDay: z.string(),
  campusWeekdays: z.array(z.number()),
  entries: z.array(entrySchema),
  summary: summarySchema,
});

const daySchema = z.object({
  date: z.string(),
  weekday: z.number(),
  type: z.enum(["CAMPUS", "HOMESCHOOL", "CLOSED", "SPECIAL_EVENT", "NO_SCHOOL"]),
  name: z.string().nullable(),
  week: z.number().nullable(),
});

const serializeEntry = (entry: CalendarEntry) => ({
  id: entry.id,
  kind: entry.kind as EntryKind,
  name: entry.name,
  note: entry.note,
  startDate: formatDay(entry.startDate),
  endDate: formatDay(entry.endDate),
});

function serializeYear(year: SchoolYear & { entries: CalendarEntry[] }) {
  return {
    id: year.id,
    name: year.name,
    firstDay: formatDay(year.firstDay),
    lastDay: formatDay(year.lastDay),
    campusWeekdays: year.campusWeekdays,
    entries: year.entries.map(serializeEntry),
    summary: summarizeYear(toYearData(year)),
  };
}

const withEntries = {
  entries: { orderBy: [{ startDate: "asc" }, { endDate: "asc" }] },
} satisfies Prisma.SchoolYearInclude;

/// A range of days the app will answer for at once: a year, with a little to spare.
const MAX_RANGE_DAYS = 420;

/// The school calendar. Everyone signed in can read it (it is printed and posted for
/// the families too); only an administrator changes it.
export const calendarRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  const findYear = async (schoolId: string, id: string) => {
    const year = await prisma.schoolYear.findFirst({
      where: { id, schoolId },
      include: withEntries,
    });
    if (!year) throw notFound("School year");
    return year;
  };

  app.get(
    "/calendar/years",
    {
      schema: {
        tags: ["calendar"],
        summary: "List the school years, newest first, with their closures and events",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ years: z.array(yearSchema) }) },
      },
    },
    async (request) => {
      const years = await prisma.schoolYear.findMany({
        where: { schoolId: request.caller.schoolId },
        include: withEntries,
        orderBy: { firstDay: "desc" },
      });
      return { years: years.map(serializeYear) };
    },
  );

  app.post(
    "/calendar/years",
    {
      schema: {
        tags: ["calendar"],
        summary: "Create a school year",
        description:
          "Give a name, first day, last day and campus weekdays, or pass `template: \"dia-2026-27\"` to start from the printed 2026-27 calendar with its closures and teacher training days already entered.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          name: z.string().min(1).optional(),
          firstDay: day.optional(),
          lastDay: day.optional(),
          campusWeekdays: weekdays.default([2, 4]),
          template: z.literal("dia-2026-27").optional(),
        }),
        response: { 201: yearSchema, 400: errorSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { template } = request.body;

      if (template) {
        const created = await prisma.schoolYear.create({
          data: dia2026YearData(request.caller.schoolId, request.body.name?.trim() || undefined),
          include: withEntries,
        });
        return reply.code(201).send(serializeYear(created));
      }

      const { name, firstDay, lastDay } = request.body;
      if (!name || !firstDay || !lastDay) {
        throw badRequest("A school year needs a name, a first day and a last day");
      }
      const campusWeekdays = normalizeWeekdays(request.body.campusWeekdays);
      checkYear({ firstDay, lastDay, campusWeekdays });

      const created = await prisma.schoolYear.create({
        data: {
          schoolId: request.caller.schoolId,
          name: name.trim(),
          firstDay: parseDay(firstDay),
          lastDay: parseDay(lastDay),
          campusWeekdays,
        },
        include: withEntries,
      });
      return reply.code(201).send(serializeYear(created));
    },
  );

  app.patch(
    "/calendar/years/:id",
    {
      schema: {
        tags: ["calendar"],
        summary: "Change a school year's name, dates or campus weekdays",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1).optional(),
          firstDay: day.optional(),
          lastDay: day.optional(),
          campusWeekdays: weekdays.optional(),
        }),
        response: { 200: yearSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const year = await findYear(request.caller.schoolId, request.params.id);

      const firstDay = request.body.firstDay ?? formatDay(year.firstDay);
      const lastDay = request.body.lastDay ?? formatDay(year.lastDay);
      const campusWeekdays = normalizeWeekdays(request.body.campusWeekdays ?? year.campusWeekdays);
      checkYear({ firstDay, lastDay, campusWeekdays });

      const updated = await prisma.schoolYear.update({
        where: { id: year.id },
        data: {
          name: request.body.name?.trim(),
          firstDay: parseDay(firstDay),
          lastDay: parseDay(lastDay),
          campusWeekdays,
        },
        include: withEntries,
      });
      return serializeYear(updated);
    },
  );

  app.delete(
    "/calendar/years/:id",
    {
      schema: {
        tags: ["calendar"],
        summary: "Delete a school year and everything entered on its calendar",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const year = await findYear(request.caller.schoolId, request.params.id);
      await prisma.schoolYear.delete({ where: { id: year.id } });
      return reply.code(204).send(null);
    },
  );

  const entryBody = z.object({
    kind,
    name: z.string().min(1),
    note: z.string().nullable().optional(),
    startDate: day,
    endDate: day.optional(),
  });

  app.post(
    "/calendar/years/:id/entries",
    {
      schema: {
        tags: ["calendar"],
        summary: "Add a closure or teacher training day to a school year",
        description: "`endDate` defaults to `startDate`: one day.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: entryBody,
        response: { 201: entrySchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const year = await findYear(request.caller.schoolId, request.params.id);
      const { startDate, name, note } = request.body;
      const endDate = request.body.endDate ?? startDate;
      checkEntry(toYearData(year), { startDate, endDate, name });

      const created = await prisma.calendarEntry.create({
        data: {
          yearId: year.id,
          kind: request.body.kind,
          name: name.trim(),
          note: note?.trim() || null,
          startDate: parseDay(startDate),
          endDate: parseDay(endDate),
        },
      });
      return reply.code(201).send(serializeEntry(created));
    },
  );

  app.patch(
    "/calendar/entries/:id",
    {
      schema: {
        tags: ["calendar"],
        summary: "Change a calendar entry",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: entryBody.partial(),
        response: { 200: entrySchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const entry = await prisma.calendarEntry.findFirst({
        where: { id: request.params.id, year: { schoolId: request.caller.schoolId } },
        include: { year: true },
      });
      if (!entry) throw notFound("Calendar entry");

      const startDate = request.body.startDate ?? formatDay(entry.startDate);
      const endDate = request.body.endDate ?? formatDay(entry.endDate);
      const name = request.body.name ?? entry.name;
      checkEntry(
        { firstDay: formatDay(entry.year.firstDay), lastDay: formatDay(entry.year.lastDay) },
        { startDate, endDate, name },
      );

      const updated = await prisma.calendarEntry.update({
        where: { id: entry.id },
        data: {
          kind: request.body.kind,
          name: name.trim(),
          note: request.body.note === undefined ? undefined : request.body.note?.trim() || null,
          startDate: parseDay(startDate),
          endDate: parseDay(endDate),
        },
      });
      return serializeEntry(updated);
    },
  );

  app.delete(
    "/calendar/entries/:id",
    {
      schema: {
        tags: ["calendar"],
        summary: "Remove a calendar entry",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { count } = await prisma.calendarEntry.deleteMany({
        where: { id: request.params.id, year: { schoolId: request.caller.schoolId } },
      });
      if (count === 0) throw notFound("Calendar entry");
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/calendar/years/:id/days",
    {
      schema: {
        tags: ["calendar"],
        summary: "What kind of day each date is",
        description:
          "Every date from `from` to `to` (default: the whole year), as campus, homeschool, closed, special event or no school, with its closure name and instructional week.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ from: day.optional(), to: day.optional() }),
        response: {
          200: z.object({ yearId: z.string(), days: z.array(daySchema) }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const year = await findYear(request.caller.schoolId, request.params.id);
      const data = toYearData(year);

      const from = request.query.from ?? data.firstDay;
      const to = request.query.to ?? data.lastDay;
      parseDay(from);
      parseDay(to);
      if (to < from) throw badRequest("`to` has to be on or after `from`");
      if (addDays(from, MAX_RANGE_DAYS) < to) {
        throw badRequest(`Ask for at most ${MAX_RANGE_DAYS} days at a time`);
      }

      return { yearId: year.id, days: daysBetween(data, from, to) };
    },
  );
};
