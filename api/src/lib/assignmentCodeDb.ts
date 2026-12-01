import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { formatDay } from "./attendance.js";
import { cleanTitle } from "./plans.js";
import { makeCode, subjectCodeFor, uniqueCode } from "./assignmentCode.js";

/* The database half of assignment IDs (the rules are in assignmentCode.ts).

   An ID is made once, the first time a piece of work or an assignment is seen without one, and
   never changed by the app afterwards. Anything that creates work calls into here; the server
   also runs `backfillAssignmentCodes` when it starts, so work that was there before IDs existed
   (and anything a path forgot) gets one without anybody running a script. */

type Db = Prisma.TransactionClient;

const today = () => new Date().toISOString().slice(0, 10);

/// The class part of the class's IDs: the one the teacher set, or else worked out from its name
/// and kept, so it does not shift if the class is renamed later.
async function classCode(db: Db, section: { id: string; name: string; idCode: string | null }): Promise<string> {
  if (section.idCode) return section.idCode;
  const idCode = subjectCodeFor(section.name);
  await db.courseSection.update({ where: { id: section.id }, data: { idCode } });
  return idCode;
}

/// The work sets of a class by title, made if they are new. A new one gets its ID now, from the
/// school year of `day` (the day being planned). Returns each title's id.
export async function ensureWorks(db: Db, sectionId: string, titles: string[], day: string): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (titles.length === 0) return result;

  const existing = await db.planWork.findMany({ where: { sectionId, title: { in: titles } }, select: { id: true, title: true } });
  for (const work of existing) result.set(work.title, work.id);
  const missing = titles.filter((t) => !result.has(t));
  if (missing.length === 0) return result;

  const section = await db.courseSection.findUniqueOrThrow({ where: { id: sectionId }, select: { id: true, name: true, idCode: true } });
  const subject = await classCode(db, section);
  const taken = new Set(
    (await db.planWork.findMany({ where: { sectionId, code: { not: null } }, select: { code: true } })).map((w) => w.code!),
  );
  for (const title of missing) {
    const code = uniqueCode(makeCode({ day, subject, title }), taken);
    taken.add(code);
    const work = await db.planWork.create({ data: { sectionId, title, code }, select: { id: true } });
    result.set(title, work.id);
  }
  return result;
}

/// Gives an ID to every work set and assignment of one class that has none. Returns how many it
/// gave out. Safe to run any time and as often as you like.
export async function fillAssignmentCodes(sectionId: string, db: Db = prisma): Promise<number> {
  const section = await db.courseSection.findUnique({ where: { id: sectionId }, select: { id: true, name: true, idCode: true } });
  if (!section) return 0;

  const [uncodedWork, uncodedAssignments] = await Promise.all([
    db.planWork.count({ where: { sectionId, code: null } }),
    db.assignment.count({ where: { code: null, gradebook: { sectionId, isTemplate: false } } }),
  ]);
  if (uncodedWork === 0 && uncodedAssignments === 0) return 0;

  const subject = await classCode(db, section);
  let given = 0;

  // The plan's own work first: the assignments it made take its IDs.
  if (uncodedWork > 0) {
    const works = await db.planWork.findMany({
      where: { sectionId },
      select: { id: true, title: true, code: true, items: { select: { kind: true, day: { select: { date: true } } } } },
      orderBy: { title: "asc" },
    });
    const taken = new Set(works.map((w) => w.code).filter((c): c is string => !!c));
    for (const work of works) {
      if (work.code) continue;
      const days = (kind?: string) =>
        work.items
          .filter((i) => !kind || i.kind === kind)
          .map((i) => formatDay(i.day.date))
          .sort();
      const day = days("WORK")[0] ?? days()[0] ?? today();
      const code = uniqueCode(makeCode({ day, subject, title: work.title }), taken);
      taken.add(code);
      await db.planWork.update({ where: { id: work.id }, data: { code } });
      given++;
    }
  }

  // Then each gradebook's assignments.
  if (uncodedAssignments > 0) {
    const planCodes = new Map(
      (await db.planWork.findMany({ where: { sectionId, code: { not: null } }, select: { id: true, code: true } })).map((w) => [
        `work:${w.id}`,
        w.code!,
      ]),
    );
    const books = await db.gradebook.findMany({
      where: { sectionId, isTemplate: false, assignments: { some: { code: null } } },
      select: {
        assignments: {
          select: { id: true, name: true, code: true, planKey: true, assignedOn: true, dueOn: true, createdAt: true },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        },
      },
    });
    for (const book of books) {
      const taken = new Set(book.assignments.map((a) => a.code).filter((c): c is string => !!c));
      // Plan-made homework first, so a hand-made assignment cannot take its ID.
      const todo = book.assignments.filter((a) => !a.code).sort((a, b) => Number(!!b.planKey) - Number(!!a.planKey));
      for (const a of todo) {
        const fromPlan = a.planKey ? planCodes.get(a.planKey) : undefined;
        const day = formatDay(a.dueOn ?? a.assignedOn ?? a.createdAt);
        const code = uniqueCode(fromPlan ?? makeCode({ day, subject, title: cleanTitle(a.name) }), taken);
        taken.add(code);
        await db.assignment.update({ where: { id: a.id }, data: { code } });
        given++;
      }
    }
  }
  return given;
}

/// `fillAssignmentCodes` for a caller that has already done its real work: an ID that cannot be made
/// now is logged and made on the next pass, and is no reason to fail a save.
export async function fillAssignmentCodesQuietly(
  sectionId: string | null | undefined,
  log: { error: (o: object, m: string) => void },
) {
  if (!sectionId) return;
  try {
    await fillAssignmentCodes(sectionId);
  } catch (error) {
    log.error({ err: error, sectionId }, "could not fill in assignment IDs");
  }
}

/// Every class's missing IDs, one class at a time (a failure in one does not stop the rest).
/// Run when the server starts.
export async function backfillAssignmentCodes(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }) {
  const sections = await prisma.courseSection.findMany({
    where: {
      OR: [{ planWork: { some: { code: null } } }, { gradebooks: { some: { isTemplate: false, assignments: { some: { code: null } } } } }],
    },
    select: { id: true, name: true },
  });
  let given = 0;
  for (const section of sections) {
    try {
      given += await fillAssignmentCodes(section.id);
    } catch (error) {
      log.error({ err: error, section: section.name }, "could not fill in assignment IDs");
    }
  }
  if (given > 0) log.info({ given, classes: sections.length }, "assignment IDs filled in");
  return given;
}
