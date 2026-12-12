import { Prisma, type ScoreSource } from "@prisma/client";
import { prisma } from "./prisma.js";
import type { FastifyBaseLogger } from "fastify";
import { badRequest, notFound } from "./errors.js";
import { sendMarkAlerts } from "./alerts.js";

type Tx = Prisma.TransactionClient;

export interface ScoreWrite {
  assignmentId: string;
  studentId: string;
  /// A number, or null to clear the number. Points above the assignment total are
  /// allowed on purpose: that is how extra credit is given.
  points?: number | null;
  /// A grade code id, or null to clear the code.
  codeId?: string | null;
  comment?: string | null;
  /// Handed in late: the school's late penalty comes off the points. Dropped when there are no
  /// points, since there is nothing to take it off.
  isLate?: boolean;
  /// Why, when the code asked for needs an administrator's approval (EX): it
  /// travels with the request so the administrator can see the circumstances.
  reason?: string | null;
}

export interface WriteContext {
  actorId: string;
  schoolId: string;
  source: ScoreSource;
  /// An administrator. Anyone else asking for a code that `requiresApproval`
  /// files a request instead of changing the mark.
  canApprove: boolean;
  /// When given, parents are told about marks that become MWP, MWA, MUR, INC or
  /// REDO. Only typed-in marks alert: an import or a copy would otherwise email
  /// a whole term at once.
  log?: FastifyBaseLogger;
}

export interface WriteResult {
  score: Awaited<ReturnType<Tx["score"]["update"]>>;
  /// The code asked for was one only an administrator may apply, so a request was
  /// filed and the mark left as it was.
  excuseRequested: boolean;
  /// The mark's points or code actually changed.
  changed: boolean;
}


const toNumber = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

/// Every mark in the system goes through here — manual entry, bulk entry, and
/// spreadsheet import alike — so the pending flags and the audit trail can never
/// drift apart from the marks themselves.
export async function writeScore(
  tx: Tx,
  write: ScoreWrite,
  ctx: WriteContext,
): Promise<WriteResult> {
  const assignment = await tx.assignment.findFirst({
    where: { id: write.assignmentId, gradebook: { schoolId: ctx.schoolId } },
    select: { id: true, gradebookId: true, gradebook: { select: { sectionId: true } } },
  });
  if (!assignment) throw notFound("Assignment");

  // A mark only means something for a student who is actually in the class.
  if (assignment.gradebook.sectionId) {
    const enrolled = await tx.enrollment.count({
      where: {
        sectionId: assignment.gradebook.sectionId,
        studentId: write.studentId,
        droppedOn: null,
      },
    });
    if (enrolled === 0) throw badRequest("That student is not enrolled in this class");
  }

  const code =
    write.codeId != null
      ? await tx.gradeCode.findFirst({
          where: { id: write.codeId, schoolId: ctx.schoolId, isActive: true },
        })
      : null;
  if (write.codeId != null && !code) throw badRequest("Unknown grade code");

  const existing = await tx.score.findUnique({
    where: { assignmentId_studentId: { assignmentId: write.assignmentId, studentId: write.studentId } },
    include: { code: { select: { code: true } } },
  });

  // A code that needs an administrator's approval is not applied for anyone else:
  // the mark stays as it was and a request is filed below. Re-asking for the code
  // a cell already carries is not a request, just a save.
  const needsApproval =
    !ctx.canApprove && !!code?.requiresApproval && existing?.codeId !== code.id;

  const points = write.points === undefined ? toNumber(existing?.points ?? null) : write.points;
  const codeId = needsApproval
    ? (existing?.codeId ?? null)
    : write.codeId === undefined
      ? (existing?.codeId ?? null)
      : write.codeId;
  const comment = write.comment === undefined ? (existing?.comment ?? null) : write.comment;
  const isLate = points === null ? false : write.isLate === undefined ? (existing?.isLate ?? false) : write.isLate;

  const resolvedCode =
    codeId === null
      ? null
      : codeId === code?.id
        ? code
        : await tx.gradeCode.findUnique({ where: { id: codeId } });

  // "Pending" is a property of the code, but it is stored on the score as well so
  // the pending queue is one indexed read rather than a join over every mark.
  const isPending = points === null && resolvedCode?.treatment === "PENDING";
  const wasPending = existing?.isPending ?? false;

  const data = {
    points: points === null ? null : new Prisma.Decimal(points),
    codeId,
    comment,
    isLate,
    isPending,
    // Keep the original timestamp while it stays pending, so "pending for 11 days"
    // survives an edit to the comment.
    pendingSince: isPending ? (wasPending ? existing?.pendingSince : new Date()) : null,
    resolvedAt: wasPending && !isPending ? new Date() : (existing?.resolvedAt ?? null),
  };

  const score = existing
    ? await tx.score.update({ where: { id: existing.id }, data })
    : await tx.score.create({
        data: { assignmentId: write.assignmentId, studentId: write.studentId, ...data },
      });

  const changed =
    toNumber(existing?.points ?? null) !== points ||
    (existing?.codeId ?? null) !== codeId ||
    (existing?.isLate ?? false) !== isLate;

  if (changed) {
    await tx.scoreEvent.create({
      data: {
        scoreId: score.id,
        actorId: ctx.actorId,
        source: ctx.source,
        fromPoints: existing?.points ?? null,
        toPoints: score.points,
        fromCode: existing?.code?.code ?? null,
        toCode: resolvedCode?.code ?? null,
        fromLate: existing?.isLate ?? false,
        toLate: isLate,
      },
    });
  }

  // The mark moved, so a request still waiting on the old state is out of date:
  // approving it later would overwrite what the teacher has since entered.
  if (changed) {
    await tx.excuseRequest.updateMany({
      where: { assignmentId: write.assignmentId, studentId: write.studentId, status: "PENDING" },
      data: { status: "CANCELLED", decisionNote: "The mark was changed while this request waited." },
    });
  }

  if (needsApproval && code) {
    await fileExcuseRequest(tx, {
      assignmentId: write.assignmentId,
      studentId: write.studentId,
      codeId: code.id,
      requestedById: ctx.actorId,
      schoolId: ctx.schoolId,
      reason: write.reason ?? null,
    });
  }

  return { score, excuseRequested: needsApproval, changed };
}

/// Files a request for an administrator to approve, or refreshes the one already
/// waiting on this cell instead of piling up a second.
async function fileExcuseRequest(
  tx: Tx,
  input: {
    assignmentId: string;
    studentId: string;
    codeId: string;
    requestedById: string;
    schoolId: string;
    reason: string | null;
  },
) {
  const waiting = await tx.excuseRequest.findFirst({
    where: { assignmentId: input.assignmentId, studentId: input.studentId, status: "PENDING" },
  });
  if (waiting) {
    await tx.excuseRequest.update({
      where: { id: waiting.id },
      data: {
        codeId: input.codeId,
        requestedById: input.requestedById,
        reason: input.reason ?? waiting.reason,
      },
    });
    return;
  }

  const request = await tx.excuseRequest.create({
    data: {
      assignmentId: input.assignmentId,
      studentId: input.studentId,
      codeId: input.codeId,
      requestedById: input.requestedById,
      reason: input.reason,
    },
    include: {
      code: true,
      student: { select: { firstName: true, lastName: true } },
      assignment: { select: { name: true } },
      requestedBy: { select: { firstName: true, lastName: true } },
    },
  });

  // Tell the administrators there is something to decide. In-app only: the
  // Excuses page is the queue, and an email per request would be noise.
  const admins = await tx.user.findMany({
    where: { schoolId: input.schoolId, role: "ADMIN", isActive: true },
    select: { id: true },
  });
  const who = `${request.student.firstName} ${request.student.lastName}`;
  await tx.notification.createMany({
    data: admins.map((admin) => ({
      userId: admin.id,
      type: "EXCUSE_REQUESTED" as const,
      title: `${request.code.code} requested for ${who}`,
      body: `${request.requestedBy.firstName} ${request.requestedBy.lastName} asks to excuse ${who} from "${request.assignment.name}"${input.reason ? `: ${input.reason}` : "."}`,
      link: "/excuses",
      dedupeKey: `excuse-requested:${request.id}`,
    })),
    skipDuplicates: true,
  });
}

/// An assignment marked "handed in, not marked yet" stops waiting when either
///  - every student in the class has something recorded on it, or
///  - it has work handed in (dropbox, or filed by a teacher), and every hand-in is dealt with:
///    its child has a mark given at or after it arrived, or the teacher ticked it Completed on
///    the Homework screen. Children who handed nothing in don't hold it up: one hand-in, marked,
///    is enough. A hand-in whose typed name matched nobody holds it until it is attached to a
///    child and marked, or ticked Completed.
/// Clearing it here — rather than in the grid — means it holds however the marks arrive: typed
/// in one by one, filled down a column, or uploaded from a spreadsheet. The Homework screen
/// calls it too, when a hand-in is ticked Completed or deleted.
export async function clearPendingWhenMarked(tx: Tx, assignmentIds: string[]) {
  const waiting = await tx.assignment.findMany({
    where: { id: { in: assignmentIds }, pendingSince: { not: null } },
    select: { id: true, gradebook: { select: { sectionId: true } } },
  });

  for (const assignment of waiting) {
    const sectionId = assignment.gradebook.sectionId;
    if (!sectionId) continue;

    const [roster, marked] = await Promise.all([
      tx.enrollment.count({ where: { sectionId, droppedOn: null } }),
      tx.score.count({
        where: {
          assignmentId: assignment.id,
          OR: [{ points: { not: null } }, { codeId: { not: null } }],
          student: { enrollments: { some: { sectionId, droppedOn: null } } },
        },
      }),
    ]);

    if ((roster > 0 && marked >= roster) || (await handInsDealtWith(tx, assignment.id))) {
      await tx.assignment.update({ where: { id: assignment.id }, data: { pendingSince: null } });
    }
  }
}

/// Whether an assignment has work handed in and every piece of it is dealt with: marked since it
/// arrived, or ticked Completed. False when nothing was handed in, so a column a teacher marked
/// waiting by hand (paper work) is left alone until the class is marked.
export async function handInsDealtWith(tx: Tx, assignmentId: string) {
  const handIns = await tx.dropboxSubmission.findMany({
    where: { assignmentId },
    select: { studentId: true, createdAt: true, completedAt: true },
  });
  if (handIns.length === 0) return false;

  const open = handIns.filter((h) => h.completedAt === null);
  if (open.some((h) => h.studentId === null)) return false;

  const studentIds = [...new Set(open.map((h) => h.studentId!))];
  const scores = await tx.score.findMany({
    where: {
      assignmentId,
      studentId: { in: studentIds },
      OR: [{ points: { not: null } }, { codeId: { not: null } }],
    },
    select: { studentId: true, updatedAt: true },
  });
  const markedAt = new Map(scores.map((s) => [s.studentId, s.updatedAt]));
  return open.every((h) => {
    const at = markedAt.get(h.studentId!);
    return at !== undefined && at >= h.createdAt;
  });
}

/// Applies a run of marks in one transaction: a bulk save either lands whole or
/// not at all, so a half-saved column can never be mistaken for a graded one.
export async function writeScores(writes: ScoreWrite[], ctx: WriteContext) {
  const { scores, excuseRequests, changedIds } = await prisma.$transaction(
    async (tx) => {
      const scores = [];
      const changedIds: string[] = [];
      let excuseRequests = 0;
      for (const write of writes) {
        const result = await writeScore(tx, write, ctx);
        scores.push(result.score);
        if (result.excuseRequested) excuseRequests += 1;
        if (result.changed) changedIds.push(result.score.id);
      }
      await clearPendingWhenMarked(tx, [...new Set(writes.map((w) => w.assignmentId))]);
      return { scores, excuseRequests, changedIds };
    },
    { timeout: 30_000 },
  );

  // After the marks are safely saved, never inside the transaction: a slow mail
  // server must not hold a teacher's grid, and a failed email must not undo a mark.
  const log = ctx.log;
  if (log && ctx.source === "MANUAL" && changedIds.length > 0) {
    sendMarkAlerts(log, changedIds).catch((error) => log.error({ err: error }, "mark alerts failed"));
  }

  return { scores, excuseRequests };
}
