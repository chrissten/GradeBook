/* What a family may see of an assignment.

   Published is the teacher's own switch: a draft is the teacher thinking out loud. An assignment
   the lesson plan made (see planGradebook.ts) is also held back while the plan week that first
   shows it is a draft, so a family never learns of work from a plan nobody has published. Teachers
   and administrators are not held back by either: they see everything in their gradebooks.

   Every query that serves a family asks for this, rather than writing the condition again. */

/// A Prisma `where` for the assignments a family may see.
export const FAMILY_VISIBLE_ASSIGNMENT = { status: "PUBLISHED", hiddenByPlan: false } as const;
