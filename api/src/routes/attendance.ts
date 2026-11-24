import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { AttendanceRecord } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { studentSchema } from "../lib/schemas.js";
import { serializeStudent } from "../lib/serialize.js";
import {
  isAdmin,
  isFamily,
  requireSection,
  requireStaff,
  sectionIdsForTeacher,
  studentIdsForFamily,
  type Caller,
} from "../lib/access.js";
import {
  ATTENDANCE_CODES,
  formatDay,
  parseDay,
  summarize,
  todayIn,
} from "../lib/attendance.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { noAttendanceOn } from "../lib/calendarDb.js";

const statusSchema = z.enum(["PRESENT", "TARDY", "ABSENT", "MIDDAY_ARRIVAL", "MIDDAY_DEPARTURE"]);
const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD");

const recordSchema = z.object({
  date: z.string(),
  status: statusSchema,
  /// The short form written on the roll: P, T, A, MDA or MDD.
  code: z.string(),
  note: z.string().nullable(),
});

const summarySchema = z.object({
  recorded: z.number(),
  counts: z.record(statusSchema, z.number()),
});

function serializeRecord(record: Pick<AttendanceRecord, "date" | "status" | "note">) {
  return {
    date: formatDay(record.date),
    status: record.status,
    code: ATTENDANCE_CODES[record.status].code,
    note: record.note,
  };
}

/// The students a teacher takes attendance for: everyone currently enrolled in any
/// class they teach. An administrator takes it for the whole school.
async function rosterStudentIds(caller: Caller): Promise<string[] | null> {
  if (isAdmin(caller)) return null;
  const sectionIds = await sectionIdsForTeacher(caller.id);
  const rows = await prisma.enrollment.findMany({
    where: { sectionId: { in: sectionIds }, droppedOn: null },
    select: { studentId: true },
  });
  return [...new Set(rows.map((r) => r.studentId))];
}

/// Attendance is a fact about a child's whole day, so it belongs to the student
/// rather than to a class. Teachers record it for any student they teach; the
/// family reads it back for their own children.
export const attendanceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/attendance",
    {
      schema: {
        tags: ["attendance"],
        summary: "The roll for one day",
        description:
          "Every student the caller takes attendance for, with that day's record or none. Narrow it to one class with `classId`; without it an administrator gets the whole school and a teacher everyone they teach. `noAttendance` says why attendance is not taken that day (a closure or teacher training day by name, a homeschool day, or a weekend), and attendance cannot be recorded for it. Attendance is taken on campus days only.",
        security: [{ bearerAuth: [] }],
        querystring: z.object({ date: dayParam.optional(), classId: z.string().uuid().optional() }),
        response: {
          200: z.object({
            date: z.string(),
            noAttendance: z.string().nullable(),
            students: z.array(
              z.object({
                student: studentSchema,
                record: recordSchema.nullable(),
              }),
            ),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const { caller } = request;
      requireStaff(caller);

      const school = await prisma.school.findUniqueOrThrow({
        where: { id: caller.schoolId },
        select: { timezone: true },
      });
      const day = request.query.date ?? todayIn(school.timezone);
      const date = parseDay(day);

      let studentIds: string[] | null;
      if (request.query.classId) {
        await requireSection(caller, request.query.classId);
        const rows = await prisma.enrollment.findMany({
          where: { sectionId: request.query.classId, droppedOn: null },
          select: { studentId: true },
        });
        studentIds = rows.map((r) => r.studentId);
      } else {
        studentIds = await rosterStudentIds(caller);
      }

      const students = await prisma.student.findMany({
        where: {
          schoolId: caller.schoolId,
          isActive: true,
          ...(studentIds ? { id: { in: studentIds } } : {}),
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });

      const records = await prisma.attendanceRecord.findMany({
        where: { date, studentId: { in: students.map((s) => s.id) } },
      });
      const byStudent = new Map(records.map((r) => [r.studentId, r]));

      return {
        date: day,
        noAttendance: await noAttendanceOn(caller.schoolId, day),
        students: students.map((student) => {
          const record = byStudent.get(student.id);
          return {
            student: serializeStudent(student),
            record: record ? serializeRecord(record) : null,
          };
        }),
      };
    },
  );

  app.put(
    "/attendance",
    {
      schema: {
        tags: ["attendance"],
        summary: "Record attendance for a day",
        description:
          "One record per student per day. A `status` of null clears that student's record. All of it lands or none of it does. A day that has not happened yet is refused, so is a day the school calendar says has no classes (a closure or a teacher training day; clearing a record is still allowed), and a teacher can only record students they teach.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          date: dayParam,
          records: z
            .array(
              z.object({
                studentId: z.string().uuid(),
                status: statusSchema.nullable(),
                note: z.string().max(500).nullable().optional(),
              }),
            )
            .min(1)
            .max(500),
        }),
        response: {
          200: z.object({ saved: z.number(), cleared: z.number() }),
          400: errorSchema,
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const { caller } = request;
      requireStaff(caller);

      const school = await prisma.school.findUniqueOrThrow({
        where: { id: caller.schoolId },
        select: { timezone: true },
      });
      if (request.body.date > todayIn(school.timezone)) {
        throw badRequest("Attendance cannot be recorded for a day that has not happened yet");
      }
      const date = parseDay(request.body.date);

      // Attendance is taken on campus days only. Clearing a record stays possible, so a
      // mark made before the calendar said so can still be taken back.
      if (request.body.records.some((r) => r.status !== null)) {
        const reason = await noAttendanceOn(caller.schoolId, request.body.date);
        if (reason) {
          throw badRequest(`Attendance is not taken on ${request.body.date} (${reason})`);
        }
      }

      const ids = [...new Set(request.body.records.map((r) => r.studentId))];
      const allowed = await rosterStudentIds(caller);
      const known = await prisma.student.findMany({
        where: { id: { in: ids }, schoolId: caller.schoolId },
        select: { id: true },
      });
      if (known.length !== ids.length) throw badRequest("One of those students is not at this school");
      if (allowed && ids.some((id) => !allowed.includes(id))) {
        throw forbidden("You can only take attendance for students you teach");
      }

      let saved = 0;
      let cleared = 0;
      await prisma.$transaction(async (tx) => {
        for (const record of request.body.records) {
          if (record.status === null) {
            const { count } = await tx.attendanceRecord.deleteMany({
              where: { studentId: record.studentId, date },
            });
            cleared += count;
            continue;
          }
          await tx.attendanceRecord.upsert({
            where: { studentId_date: { studentId: record.studentId, date } },
            create: {
              schoolId: caller.schoolId,
              studentId: record.studentId,
              date,
              status: record.status,
              note: record.note ?? null,
              recordedById: caller.id,
            },
            update: {
              status: record.status,
              // Leaving the note out keeps it; sending null clears it.
              ...(record.note === undefined ? {} : { note: record.note }),
              recordedById: caller.id,
            },
          });
          saved += 1;
        }
      });

      return { saved, cleared };
    },
  );

  app.get(
    "/attendance/students/:id",
    {
      schema: {
        tags: ["attendance"],
        summary: "One student's attendance over a stretch of days",
        description:
          "Defaults to the last 60 days. Staff see students they teach (an administrator, anyone); a parent or student sees their own.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ from: dayParam.optional(), to: dayParam.optional() }),
        response: {
          200: z.object({
            student: studentSchema,
            from: z.string(),
            to: z.string(),
            records: z.array(recordSchema),
            summary: summarySchema,
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const { caller } = request;

      const student = await prisma.student.findFirst({
        where: { id: request.params.id, schoolId: caller.schoolId },
      });
      if (!student) throw notFound("Student");

      if (isFamily(caller)) {
        if (!(await studentIdsForFamily(caller)).includes(student.id)) {
          throw forbidden("That is not your student");
        }
      } else {
        const allowed = await rosterStudentIds(caller);
        if (allowed && !allowed.includes(student.id)) throw forbidden("You do not teach that student");
      }

      const school = await prisma.school.findUniqueOrThrow({
        where: { id: caller.schoolId },
        select: { timezone: true },
      });
      const to = request.query.to ?? todayIn(school.timezone);
      const toDate = parseDay(to);
      const from =
        request.query.from ?? formatDay(new Date(toDate.getTime() - 59 * 86_400_000));
      const fromDate = parseDay(from);
      if (fromDate > toDate) throw badRequest("`from` is after `to`");

      const records = await prisma.attendanceRecord.findMany({
        where: { studentId: student.id, date: { gte: fromDate, lte: toDate } },
        orderBy: { date: "desc" },
      });

      return {
        student: serializeStudent(student),
        from,
        to,
        records: records.map(serializeRecord),
        summary: summarize(records),
      };
    },
  );
};
