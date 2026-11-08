import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { prisma } from "../lib/prisma.js";
import { env } from "../env.js";
import { s3 } from "../lib/aws.js";
import { errorSchema, idParam } from "../lib/http.js";
import { isAdmin, requireSection } from "../lib/access.js";
import { AppError, badRequest, notFound } from "../lib/errors.js";
import { oneLine, safeFilename } from "../lib/dropbox.js";
import {
  MAX_RESOURCES_PER_CLASS,
  RESOURCE_EXTENSIONS,
  RESOURCE_MAX_BYTES,
  resourceContentType,
  webAddress,
} from "../lib/resources.js";

const OPEN_SECONDS = 10 * 60;

const resourceSchema = z.object({
  id: z.string(),
  kind: z.enum(["LINK", "FILE"]),
  title: z.string(),
  url: z.string().nullable(),
  fileName: z.string().nullable(),
  contentType: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  visibleToFamilies: z.boolean(),
  sortOrder: z.number(),
});

const listSchema = z.object({
  resources: z.array(resourceSchema),
  /// Whether the caller may add, change and remove resources on this class.
  canEdit: z.boolean(),
  /// Present when the class takes homework through the dropbox: the page students use.
  dropboxPath: z.string().nullable(),
  /// Whether file uploads are available on this server.
  uploadsEnabled: z.boolean(),
  allowedExtensions: z.array(z.string()),
});

const resourceParams = idParam.extend({ resourceId: z.string().uuid() });

type Row = Awaited<ReturnType<typeof prisma.classResource.findFirstOrThrow>>;

function serialize(row: Row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: row.url,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    visibleToFamilies: row.visibleToFamilies,
    sortOrder: row.sortOrder,
  };
}

/// Links, documents and the like that a teacher attaches to a class. A teacher of
/// the class (or an administrator) manages them; a student or parent whose child
/// is in the class sees the ones marked visible.
export const resourceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  async function editable(request: { caller: Parameters<typeof requireSection>[0] }, classId: string) {
    return requireSection(request.caller, classId, { write: true });
  }

  async function nextOrder(sectionId: string) {
    const last = await prisma.classResource.aggregate({
      where: { sectionId },
      _max: { sortOrder: true },
    });
    return (last._max.sortOrder ?? 0) + 1;
  }

  async function assertRoom(sectionId: string) {
    const count = await prisma.classResource.count({ where: { sectionId } });
    if (count >= MAX_RESOURCES_PER_CLASS) {
      throw badRequest(`A class can hold up to ${MAX_RESOURCES_PER_CLASS} resources`);
    }
  }

  app.get(
    "/classes/:id/resources",
    {
      schema: {
        tags: ["resources"],
        summary: "The links and documents on a class",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: listSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const section = await requireSection(request.caller, request.params.id);
      const canEdit =
        isAdmin(request.caller) ||
        (request.caller.role === "TEACHER" &&
          section.teachers.some((t) => t.teacherId === request.caller.id));

      const rows = await prisma.classResource.findMany({
        where: { sectionId: section.id, ...(canEdit ? {} : { visibleToFamilies: true }) },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });

      return {
        resources: rows.map(serialize),
        canEdit,
        dropboxPath: section.acceptsHomework ? "/dropbox" : null,
        uploadsEnabled: Boolean(env.DROPBOX_BUCKET),
        allowedExtensions: RESOURCE_EXTENSIONS,
      };
    },
  );

  app.post(
    "/classes/:id/resources",
    {
      schema: {
        tags: ["resources"],
        summary: "Add a link to a class",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          title: z.string().trim().min(1).max(120),
          url: z.string().trim().min(1).max(2000),
          visibleToFamilies: z.boolean().default(true),
        }),
        response: { 201: resourceSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const section = await editable(request, request.params.id);
      const url = webAddress(request.body.url);
      if (!url) throw badRequest("Enter a web address starting with http:// or https://");
      await assertRoom(section.id);

      const row = await prisma.classResource.create({
        data: {
          sectionId: section.id,
          kind: "LINK",
          title: oneLine(request.body.title, 120),
          url,
          visibleToFamilies: request.body.visibleToFamilies,
          sortOrder: await nextOrder(section.id),
          createdById: request.caller.id,
        },
      });
      return reply.code(201).send(serialize(row));
    },
  );

  app.post(
    "/classes/:id/resources/upload",
    {
      schema: {
        tags: ["resources"],
        summary: "Upload a document to a class",
        description:
          "Multipart form: `file`, `title` (optional, defaults to the file name) and `visibleToFamilies` (`false` to keep it to staff).",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 201: resourceSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
      const section = await editable(request, request.params.id);
      if (!env.DROPBOX_BUCKET) {
        throw new AppError(503, "Service Unavailable", "File storage is not set up on this server yet");
      }
      await assertRoom(section.id);

      const fields: Record<string, string> = {};
      let file: { name: string; data: Buffer } | null = null;
      const parts = request.parts({ limits: { fileSize: RESOURCE_MAX_BYTES, files: 2, fields: 6 } });
      for await (const part of parts) {
        if (part.type === "field") {
          if (typeof part.value === "string") fields[part.fieldname] = part.value;
          continue;
        }
        if (!part.filename) {
          await part.toBuffer().catch(() => undefined);
          continue;
        }
        if (file) throw badRequest("Upload one file at a time");
        const data = await part.toBuffer();
        if (part.file.truncated) {
          throw badRequest(`That file is larger than ${RESOURCE_MAX_BYTES / 1024 / 1024} MB`);
        }
        file = { name: part.filename, data };
      }
      if (!file || file.data.length === 0) throw badRequest("Choose a file to upload");

      const contentType = resourceContentType(file.name);
      if (!contentType) {
        throw badRequest(`That kind of file isn't accepted. Use one of: ${RESOURCE_EXTENSIONS.join(" ")}`);
      }

      const fileName = safeFilename(file.name);
      const key = `resources/${section.id}/${randomUUID()}/${fileName}`;
      await s3.send(
        new PutObjectCommand({
          Bucket: env.DROPBOX_BUCKET,
          Key: key,
          Body: file.data,
          ContentType: contentType,
        }),
      );

      const title = oneLine(fields.title ?? "", 120) || fileName;
      const row = await prisma.classResource.create({
        data: {
          sectionId: section.id,
          kind: "FILE",
          title,
          fileKey: key,
          fileName,
          contentType,
          sizeBytes: file.data.length,
          visibleToFamilies: fields.visibleToFamilies !== "false",
          sortOrder: await nextOrder(section.id),
          createdById: request.caller.id,
        },
      });
      return reply.code(201).send(serialize(row));
    },
  );

  app.patch(
    "/classes/:id/resources/:resourceId",
    {
      schema: {
        tags: ["resources"],
        summary: "Rename a resource, change its link, or show or hide it from families",
        security: [{ bearerAuth: [] }],
        params: resourceParams,
        body: z.object({
          title: z.string().trim().min(1).max(120).optional(),
          url: z.string().trim().min(1).max(2000).optional(),
          visibleToFamilies: z.boolean().optional(),
        }),
        response: { 200: resourceSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const section = await editable(request, request.params.id);
      const row = await prisma.classResource.findFirst({
        where: { id: request.params.resourceId, sectionId: section.id },
      });
      if (!row) throw notFound("Resource");

      let url: string | undefined;
      if (request.body.url !== undefined) {
        if (row.kind !== "LINK") throw badRequest("Only a link has an address to change");
        const clean = webAddress(request.body.url);
        if (!clean) throw badRequest("Enter a web address starting with http:// or https://");
        url = clean;
      }

      const updated = await prisma.classResource.update({
        where: { id: row.id },
        data: {
          title: request.body.title === undefined ? undefined : oneLine(request.body.title, 120),
          url,
          visibleToFamilies: request.body.visibleToFamilies,
        },
      });
      return serialize(updated);
    },
  );

  app.post(
    "/classes/:id/resources/:resourceId/move",
    {
      schema: {
        tags: ["resources"],
        summary: "Move a resource up or down the list",
        security: [{ bearerAuth: [] }],
        params: resourceParams,
        body: z.object({ direction: z.enum(["up", "down"]) }),
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const section = await editable(request, request.params.id);
      const rows = await prisma.classResource.findMany({
        where: { sectionId: section.id },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: { id: true },
      });
      const from = rows.findIndex((r) => r.id === request.params.resourceId);
      if (from === -1) throw notFound("Resource");
      const to = request.body.direction === "up" ? from - 1 : from + 1;
      if (to >= 0 && to < rows.length) {
        const ids = rows.map((r) => r.id);
        [ids[from], ids[to]] = [ids[to], ids[from]];
        // Renumber the whole list so ties and gaps never leave the order ambiguous.
        await prisma.$transaction(
          ids.map((id, index) =>
            prisma.classResource.update({ where: { id }, data: { sortOrder: index + 1 } }),
          ),
        );
      }
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/classes/:id/resources/:resourceId",
    {
      schema: {
        tags: ["resources"],
        summary: "Remove a resource from a class",
        security: [{ bearerAuth: [] }],
        params: resourceParams,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const section = await editable(request, request.params.id);
      const row = await prisma.classResource.findFirst({
        where: { id: request.params.resourceId, sectionId: section.id },
      });
      if (!row) throw notFound("Resource");

      await prisma.classResource.delete({ where: { id: row.id } });

      // The record is what makes a file reachable, so it goes first. Removing the stored
      // copy is best effort: if the server's AWS user may not delete, the file is
      // orphaned but no longer linked from anywhere.
      if (row.fileKey && env.DROPBOX_BUCKET) {
        await s3
          .send(new DeleteObjectCommand({ Bucket: env.DROPBOX_BUCKET, Key: row.fileKey }))
          .catch((error) => request.log.warn({ err: error, key: row.fileKey }, "could not delete stored resource"));
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/classes/:id/resources/:resourceId/open",
    {
      schema: {
        tags: ["resources"],
        summary: "A short-lived link to open an uploaded document",
        security: [{ bearerAuth: [] }],
        params: resourceParams,
        querystring: z.object({ download: z.enum(["true"]).optional() }),
        response: { 200: z.object({ url: z.string() }), 403: errorSchema, 404: errorSchema, 503: errorSchema },
      },
    },
    async (request) => {
      const section = await requireSection(request.caller, request.params.id);
      const canEdit =
        isAdmin(request.caller) ||
        (request.caller.role === "TEACHER" &&
          section.teachers.some((t) => t.teacherId === request.caller.id));

      const row = await prisma.classResource.findFirst({
        where: {
          id: request.params.resourceId,
          sectionId: section.id,
          kind: "FILE",
          ...(canEdit ? {} : { visibleToFamilies: true }),
        },
      });
      if (!row?.fileKey) throw notFound("Resource");
      if (!env.DROPBOX_BUCKET) {
        throw new AppError(503, "Service Unavailable", "File storage is not set up on this server yet");
      }

      const inline = !request.query.download && row.contentType !== "text/csv";
      const url = await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: env.DROPBOX_BUCKET,
          Key: row.fileKey,
          ResponseContentType: row.contentType ?? undefined,
          ResponseContentDisposition: `${inline ? "inline" : "attachment"}; filename="${row.fileName ?? "file"}"`,
        }),
        { expiresIn: OPEN_SECONDS },
      );
      return { url };
    },
  );
};
