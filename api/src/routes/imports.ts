import { z } from "zod";
import ExcelJS from "exceljs";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { isAdmin, requireGradebook } from "../lib/access.js";
import { writeScores } from "../lib/scores.js";
import {
  findIdentityColumn,
  matchStudent,
  parseSpreadsheet,
  readCell,
  markText,
} from "../lib/spreadsheet.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";

const previewRowSchema = z.object({
  rowNumber: z.number(),
  studentId: z.string().nullable(),
  studentLabel: z.string(),
  status: z.enum(["OK", "WARNING", "ERROR"]),
  message: z.string().nullable(),
  marks: z.array(
    z.object({
      assignmentId: z.string().nullable(),
      assignmentName: z.string(),
      previous: z.string().nullable(),
      value: z.string(),
      status: z.enum(["OK", "WARNING", "ERROR"]),
      message: z.string().nullable(),
    }),
  ),
});

const batchSchema = z.object({
  id: z.string(),
  gradebookId: z.string(),
  fileName: z.string(),
  status: z.enum(["PREVIEW", "COMMITTED", "CANCELLED", "FAILED"]),
  rowCount: z.number(),
  errorCount: z.number(),
  createdAt: z.string(),
  committedAt: z.string().nullable(),
});

/// Uploading a spreadsheet never writes a mark. It parses the file, matches every
/// row against the roster and every column against the assignments, and hands the
/// teacher a preview to approve. A term of grades is too easy to destroy with a
/// mis-aligned column for anything else to be acceptable.
export const importRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.post(
    "/gradebooks/:id/imports",
    {
      schema: {
        tags: ["imports"],
        summary: "Upload a spreadsheet and get back a row-by-row preview",
        description:
          "Multipart upload of a .xlsx or .csv. The first column identifies the student (student number, \"Last, First\", or \"First Last\"); every other column header is matched to an assignment by name. Cells hold points or a grade code; points followed by L (\"9L\") are late, and lose the school's late penalty. A blank cell is left alone, a dash clears the mark.",
        security: [{ bearerAuth: [] }],
        consumes: ["multipart/form-data"],
        params: idParam,
        response: {
          200: z.object({
            batch: batchSchema,
            rows: z.array(previewRowSchema),
            unmatchedColumns: z.array(z.string()),
            summary: z.object({
              rows: z.number(),
              marks: z.number(),
              errors: z.number(),
              warnings: z.number(),
            }),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      if (!gradebook.sectionId) throw badRequest("A template has no roster to import against");

      const file = await request.file();
      if (!file) throw badRequest("No file was uploaded");
      const buffer = await file.toBuffer();

      const sheet = await parseSpreadsheet(buffer, file.filename);
      const identityColumn = findIdentityColumn(sheet.header);

      const [roster, assignments, codes] = await Promise.all([
        prisma.enrollment.findMany({
          where: { sectionId: gradebook.sectionId, droppedOn: null },
          include: { student: true },
        }),
        prisma.assignment.findMany({ where: { gradebookId: gradebook.id } }),
        prisma.gradeCode.findMany({ where: { schoolId: request.caller.schoolId, isActive: true } }),
      ]);

      const students = roster.map((e) => ({
        id: e.student.id,
        studentNumber: e.student.studentNumber,
        firstName: e.student.firstName,
        lastName: e.student.lastName,
      }));

      // Columns map to assignments by name. One that matches nothing is reported
      // rather than guessed at.
      const columns = sheet.header.map((name, index) => {
        if (index === identityColumn) return { index, name, assignment: null, identity: true };
        const assignment =
          assignments.find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null;
        return { index, name, assignment, identity: false };
      });

      const unmatchedColumns = columns
        .filter((c) => !c.identity && !c.assignment && c.name.trim() !== "")
        .map((c) => c.name);

      const existing = await prisma.score.findMany({
        where: { assignmentId: { in: assignments.map((a) => a.id) } },
        include: { code: true },
      });
      const existingKey = (assignmentId: string, studentId: string) => `${assignmentId}:${studentId}`;
      const existingByKey = new Map(
        existing.map((s) => [existingKey(s.assignmentId, s.studentId), s]),
      );

      const rows: z.infer<typeof previewRowSchema>[] = [];
      let markCount = 0;
      let errorCount = 0;
      let warningCount = 0;

      // The downloaded template carries a "Points possible" row under the header.
      // It comes back on the round trip and is a legend, not a student.
      const LEGEND_ROWS = ["points possible", "total points", "points", "weight", "category"];

      for (const row of sheet.rows) {
        const label = String(row.cells[identityColumn] ?? "").trim();
        if (LEGEND_ROWS.includes(label.toLowerCase())) continue;

        const { student, reason } = matchStudent(label, students);

        const marks: z.infer<typeof previewRowSchema>["marks"] = [];

        for (const column of columns) {
          if (column.identity) continue;
          const raw = row.cells[column.index] ?? null;
          if (raw === null || String(raw).trim() === "") continue;

          if (!column.assignment) {
            marks.push({
              assignmentId: null,
              assignmentName: column.name,
              previous: null,
              value: String(raw),
              status: "ERROR",
              message: "No assignment in this gradebook has that name",
            });
            continue;
          }

          const reading = readCell(raw, codes);
          const previous = student
            ? existingByKey.get(existingKey(column.assignment.id, student.id))
            : undefined;
          const previousLabel = previous
            ? String(
                markText({
                  points: previous.points === null ? null : Number(previous.points),
                  isLate: previous.isLate,
                  code: previous.code?.code ?? null,
                }),
              ) || null
            : null;

          if (reading.error) {
            marks.push({
              assignmentId: column.assignment.id,
              assignmentName: column.name,
              previous: previousLabel,
              value: String(raw),
              status: "ERROR",
              message: reading.error,
            });
            continue;
          }

          // Over the points possible is fine — extra credit — but it is worth
          // saying out loud in the preview in case a column landed one across.
          const over =
            reading.points !== null && reading.points > Number(column.assignment.pointsPossible);

          marks.push({
            assignmentId: column.assignment.id,
            assignmentName: column.name,
            previous: previousLabel,
            value: String(raw),
            status: over ? "WARNING" : "OK",
            message: over
              ? `Above the ${Number(column.assignment.pointsPossible)} points possible — extra credit?`
              : previousLabel !== null
                ? `Replaces ${previousLabel}`
                : null,
          });
          markCount += 1;
        }

        const rowErrors = marks.filter((m) => m.status === "ERROR").length;
        const rowWarnings = marks.filter((m) => m.status === "WARNING").length;
        const status = !student || rowErrors > 0 ? "ERROR" : rowWarnings > 0 ? "WARNING" : "OK";
        if (status === "ERROR") errorCount += 1;
        if (status === "WARNING") warningCount += 1;

        rows.push({
          rowNumber: row.rowNumber,
          studentId: student?.id ?? null,
          studentLabel: label,
          status,
          message: student ? (rowErrors > 0 ? "Some marks in this row cannot be read" : null) : (reason ?? null),
          marks,
        });
      }

      const batch = await prisma.$transaction(async (tx) => {
        const created = await tx.importBatch.create({
          data: {
            gradebookId: gradebook.id,
            uploaderId: request.caller.id,
            fileName: file.filename,
            rowCount: rows.length,
            errorCount,
            mapping: {
              identityColumn,
              columns: columns.map((c) => ({
                name: c.name,
                assignmentId: c.assignment?.id ?? null,
              })),
            } as Prisma.InputJsonValue,
          },
        });

        // The rows are stored, not just returned, so the commit applies exactly
        // what the teacher approved rather than re-reading a file that may have
        // changed underneath them.
        for (const row of rows) {
          for (const mark of row.marks) {
            await tx.importRow.create({
              data: {
                batchId: created.id,
                rowNumber: row.rowNumber,
                raw: { student: row.studentLabel, column: mark.assignmentName, value: mark.value },
                studentId: row.studentId,
                assignmentId: mark.assignmentId,
                points:
                  mark.status === "ERROR" || row.studentId === null
                    ? null
                    : readCell(mark.value, codes).points?.toString() ?? null,
                codeId:
                  mark.status === "ERROR" || row.studentId === null
                    ? null
                    : readCell(mark.value, codes).codeId,
                isLate:
                  mark.status !== "ERROR" && row.studentId !== null && readCell(mark.value, codes).isLate,
                status: row.studentId === null ? "ERROR" : mark.status,
                message: mark.message,
              },
            });
          }
        }

        return created;
      });

      return {
        batch: {
          id: batch.id,
          gradebookId: batch.gradebookId,
          fileName: batch.fileName,
          status: batch.status,
          rowCount: batch.rowCount,
          errorCount: batch.errorCount,
          createdAt: batch.createdAt.toISOString(),
          committedAt: null,
        },
        rows,
        unmatchedColumns,
        summary: { rows: rows.length, marks: markCount, errors: errorCount, warnings: warningCount },
      };
    },
  );

  app.post(
    "/imports/:id/commit",
    {
      schema: {
        tags: ["imports"],
        summary: "Apply a previewed import",
        description:
          "Writes every readable mark in one transaction. Rows that could not be matched are skipped and reported; nothing is written twice, because a committed batch cannot be committed again.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          /// Commit only these rows; omit to take everything readable.
          rowNumbers: z.array(z.number().int()).optional(),
        }),
        response: {
          200: z.object({ written: z.number(), skipped: z.number(), excuseRequests: z.number() }),
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      const batch = await prisma.importBatch.findUnique({
        where: { id: request.params.id },
        include: { rows: true },
      });
      if (!batch) throw notFound("Import");
      await requireGradebook(request.caller, batch.gradebookId, { write: true });
      if (batch.status !== "PREVIEW") throw conflict(`This import was already ${batch.status.toLowerCase()}`);

      const wanted = request.body.rowNumbers ? new Set(request.body.rowNumbers) : null;
      const applicable = batch.rows.filter(
        (r) =>
          r.status !== "ERROR" &&
          r.studentId &&
          r.assignmentId &&
          (!wanted || wanted.has(r.rowNumber)),
      );

      const written = await writeScores(
        applicable.map((r) => ({
          assignmentId: r.assignmentId as string,
          studentId: r.studentId as string,
          points: r.points === null ? null : Number(r.points),
          codeId: r.codeId,
          isLate: r.isLate,
        })),
        {
          actorId: request.caller.id,
          schoolId: request.caller.schoolId,
          source: "IMPORT",
          canApprove: isAdmin(request.caller),
        log: request.log,
        },
      );

      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: "COMMITTED", committedAt: new Date() },
      });

      return {
        written: applicable.length - written.excuseRequests,
        skipped: batch.rows.length - applicable.length,
        excuseRequests: written.excuseRequests,
      };
    },
  );

  app.post(
    "/imports/:id/cancel",
    {
      schema: {
        tags: ["imports"],
        summary: "Throw a previewed import away",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const batch = await prisma.importBatch.findUnique({ where: { id: request.params.id } });
      if (!batch) throw notFound("Import");
      await requireGradebook(request.caller, batch.gradebookId, { write: true });

      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: "CANCELLED" },
      });
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/gradebooks/:id/imports",
    {
      schema: {
        tags: ["imports"],
        summary: "Past uploads for this gradebook",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: z.object({ imports: z.array(batchSchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      await requireGradebook(request.caller, request.params.id, { write: true });
      const batches = await prisma.importBatch.findMany({
        where: { gradebookId: request.params.id },
        orderBy: { createdAt: "desc" },
        take: 25,
      });

      return {
        imports: batches.map((b) => ({
          id: b.id,
          gradebookId: b.gradebookId,
          fileName: b.fileName,
          status: b.status,
          rowCount: b.rowCount,
          errorCount: b.errorCount,
          createdAt: b.createdAt.toISOString(),
          committedAt: b.committedAt?.toISOString() ?? null,
        })),
      };
    },
  );

  app.get(
    "/gradebooks/:id/imports/template.xlsx",
    {
      schema: {
        tags: ["imports"],
        summary: "Download a spreadsheet already laid out for this gradebook",
        description:
          "The roster down the first column, the assignments across the top, and the marks already recorded in the cells — fill it in, upload it back.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        produces: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      },
    },
    async (request, reply) => {
      // The prefilled sheet is the whole roster with the whole class's marks in
      // it, so it goes only to someone who may write the gradebook.
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      if (!gradebook.sectionId) throw badRequest("A template has no roster");

      const [roster, assignments, scores] = await Promise.all([
        prisma.enrollment.findMany({
          where: { sectionId: gradebook.sectionId, droppedOn: null },
          include: { student: true },
          orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }],
        }),
        prisma.assignment.findMany({
          where: { gradebookId: gradebook.id, status: { not: "ARCHIVED" } },
          orderBy: [{ dueOn: "asc" }, { position: "asc" }],
        }),
        prisma.score.findMany({
          where: { assignment: { gradebookId: gradebook.id } },
          include: { code: true },
        }),
      ]);

      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet(gradebook.name.slice(0, 28) || "Gradebook");

      sheet.addRow(["Student", ...assignments.map((a) => a.name)]);
      sheet.addRow([
        "Points possible",
        ...assignments.map((a) => Number(a.pointsPossible)),
      ]);

      const byKey = new Map(scores.map((s) => [`${s.assignmentId}:${s.studentId}`, s]));
      for (const enrollment of roster) {
        const student = enrollment.student;
        sheet.addRow([
          `${student.lastName}, ${student.preferredName ?? student.firstName}`,
          ...assignments.map((a) => {
            const score = byKey.get(`${a.id}:${student.id}`);
            if (!score) return "";
            return markText({
              points: score.points === null ? null : Number(score.points),
              isLate: score.isLate,
              code: score.code?.code ?? null,
            });
          }),
        ]);
      }

      sheet.getRow(1).font = { bold: true };
      sheet.getRow(2).font = { italic: true, color: { argb: "FF64748B" } };
      sheet.getColumn(1).width = 28;

      const buffer = await workbook.xlsx.writeBuffer();
      return reply
        .header(
          "content-type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        .header(
          "content-disposition",
          `attachment; filename="${gradebook.name.replace(/[^a-z0-9]+/gi, "-")}.xlsx"`,
        )
        .send(Buffer.from(buffer));
    },
  );
};
