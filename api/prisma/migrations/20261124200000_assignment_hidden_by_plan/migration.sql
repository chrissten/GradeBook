-- An assignment the lesson plan made stays hidden from families until its plan week is published.

-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN     "hiddenByPlan" BOOLEAN NOT NULL DEFAULT false;
