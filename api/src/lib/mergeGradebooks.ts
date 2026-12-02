import type { Prisma, PrismaClient } from "@prisma/client";
import { uniqueCode } from "./assignmentCode.js";

type Db = PrismaClient | Prisma.TransactionClient;

export interface MergeReport {
  className: string;
  /// The gradebook that becomes the class's one gradebook for the year.
  kept: string;
  /// Gradebooks folded into it.
  folded: { name: string; assignments: number; finalGrades: number; deleted: boolean; left: string[] }[];
  categoriesAdded: string[];
  renamedTo: string | null;
  untied: boolean;
}

/// A class runs for the whole year, so it has one gradebook, and a week, a quarter or a semester is
/// a view of it (by due date). Classes set up one gradebook per term (a Fall one and a Spring one)
/// are folded together here: every assignment, and with it every mark, moves into the gradebook
/// that already holds the most work; the emptied ones are deleted; the survivor loses its term and
/// takes the class's name. Safe to run again: a class with one gradebook is left alone.
///
/// With `write` false nothing changes and the report says what would.
export async function mergeClassGradebooks(db: PrismaClient, options: { write: boolean; sectionId?: string }): Promise<MergeReport[]> {
  const sections = await db.courseSection.findMany({
    where: options.sectionId ? { id: options.sectionId } : {},
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  const reports: MergeReport[] = [];
  for (const section of sections) {
    const books = await db.gradebook.findMany({
      where: { sectionId: section.id, isTemplate: false },
      include: { term: true, _count: { select: { assignments: true } } },
    });
    // One gradebook left tied to a term still becomes a year-long one: it is the class's, whatever
    // term it was made for.
    const alone = books.length === 1 ? books[0]! : null;
    if (books.length === 0) continue;
    if (alone && alone.termId === null && alone.name === section.name) continue;
    if (alone && alone.termId !== null && !options.sectionId) {
      // Classes with a single term gradebook (a "Quarter 1" gradebook someone has been marking in)
      // are left as they are unless asked for by name: nothing to fold, and their grades are in use.
      continue;
    }

    // The gradebook with the most work keeps going; on a tie, the earliest term.
    const ordered = [...books].sort(
      (a, b) =>
        b._count.assignments - a._count.assignments ||
        (a.term?.startDate.getTime() ?? 0) - (b.term?.startDate.getTime() ?? 0),
    );
    const kept = ordered[0]!;
    const others = ordered.slice(1);

    const report: MergeReport = {
      className: section.name,
      kept: kept.name,
      folded: [],
      categoriesAdded: [],
      renamedTo: kept.name === section.name ? null : section.name,
      untied: kept.termId !== null,
    };

    const run = async (tx: Db) => {
      const keptCategories = await tx.category.findMany({ where: { gradebookId: kept.id } });
      const categoryByName = new Map(keptCategories.map((c) => [c.name.toLowerCase(), c.id]));
      let categoryPosition = keptCategories.length;
      const heldCodes = new Set(
        (await tx.assignment.findMany({ where: { gradebookId: kept.id, code: { not: null } }, select: { code: true } })).map((a) => a.code!),
      );
      const heldKeys = new Set(
        (await tx.assignment.findMany({ where: { gradebookId: kept.id, planKey: { not: null } }, select: { planKey: true } })).map((a) => a.planKey!),
      );
      let position = await tx.assignment.count({ where: { gradebookId: kept.id } });

      for (const other of others) {
        const assignments = await tx.assignment.findMany({
          where: { gradebookId: other.id },
          include: { category: true, _count: { select: { scores: true } } },
          orderBy: [{ dueOn: "asc" }, { position: "asc" }],
        });
        const left: string[] = [];

        for (const a of assignments) {
          // A piece of work the kept gradebook already has from the plan is the same work: when the
          // duplicate holds no marks it is dropped, and when it does, it stays as ordinary work.
          if (a.planKey && heldKeys.has(a.planKey)) {
            if (a._count.scores === 0) {
              if (options.write) await tx.assignment.delete({ where: { id: a.id } });
              continue;
            }
          }

          // The category it was in, by name; a category the kept gradebook lacks is added with no
          // weight, so nobody's grade moves until the teacher gives it one.
          let categoryId: string | null = null;
          if (a.category) {
            const wanted = a.category.name.toLowerCase();
            categoryId = categoryByName.get(wanted) ?? null;
            if (!categoryId) {
              report.categoriesAdded.push(a.category.name);
              if (options.write) {
                const made = await tx.category.create({
                  data: {
                    gradebookId: kept.id,
                    name: a.category.name,
                    weight: 0,
                    planRole: a.category.planRole,
                    dropLowest: a.category.dropLowest,
                    color: a.category.color,
                    position: categoryPosition++,
                  },
                });
                categoryId = made.id;
                categoryByName.set(wanted, made.id);
              } else {
                categoryByName.set(wanted, "(new)");
              }
            }
          }

          const code = a.code ? uniqueCode(a.code, heldCodes) : null;
          if (code) heldCodes.add(code);
          const planKey = a.planKey && !heldKeys.has(a.planKey) ? a.planKey : null;
          if (planKey) heldKeys.add(planKey);
          if (a.planKey && !planKey) left.push(`${a.name} (kept as ordinary work: it holds marks)`);

          if (options.write) {
            await tx.assignment.update({
              where: { id: a.id },
              data: { gradebookId: kept.id, categoryId: categoryId === "(new)" ? null : categoryId, code, planKey, position: position++ },
            });
          }
        }

        // Final grades: one per student per gradebook. The kept gradebook's own win.
        const finals = await tx.finalGrade.findMany({ where: { gradebookId: other.id } });
        const have = new Set((await tx.finalGrade.findMany({ where: { gradebookId: kept.id }, select: { studentId: true } })).map((f) => f.studentId));
        for (const f of finals) {
          if (have.has(f.studentId)) {
            left.push(`final grade of one student (the year's already has one)`);
            continue;
          }
          if (options.write) await tx.finalGrade.update({ where: { id: f.id }, data: { gradebookId: kept.id } });
        }
        if (options.write) await tx.importBatch.updateMany({ where: { gradebookId: other.id }, data: { gradebookId: kept.id } });

        const stillThere = options.write ? await tx.assignment.count({ where: { gradebookId: other.id } }) : 0;
        const stillFinal = options.write ? await tx.finalGrade.count({ where: { gradebookId: other.id } }) : 0;
        const deletable = options.write ? stillThere === 0 && stillFinal === 0 : left.length === 0;
        if (options.write && deletable) await tx.gradebook.delete({ where: { id: other.id } });
        report.folded.push({
          name: other.name,
          assignments: assignments.length,
          finalGrades: finals.length,
          deleted: deletable,
          left,
        });
      }

      if (options.write) {
        await tx.gradebook.update({
          where: { id: kept.id },
          data: { name: section.name, termId: null },
        });
      }
    };

    if (options.write) await (db as PrismaClient).$transaction(async (tx) => run(tx));
    else await run(db);
    reports.push(report);
  }
  return reports;
}
