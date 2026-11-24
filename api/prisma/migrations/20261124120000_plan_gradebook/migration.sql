-- Lesson plan to gradebook: which plan lines feed a category, a gradebook that follows the
-- plan, and the key on an assignment the plan made.

-- CreateEnum
CREATE TYPE "PlanRole" AS ENUM ('HOMEWORK', 'TEST', 'FINAL');

-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN     "planKey" TEXT;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "planRole" "PlanRole";

-- AlterTable
ALTER TABLE "Gradebook" ADD COLUMN     "followsPlan" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_gradebookId_planKey_key" ON "Assignment"("gradebookId", "planKey");
