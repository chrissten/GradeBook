-- Families are told when a class's lesson plan is published or changed.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PLAN_CHANGED';

-- CreateEnum
CREATE TYPE "PlanChangeKind" AS ENUM ('PUBLISHED', 'CHANGED');

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN     "planAlerts" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "PlanChange" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "kind" "PlanChangeKind" NOT NULL,
    "date" DATE NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "PlanChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlanChange_notifiedAt_sectionId_idx" ON "PlanChange"("notifiedAt", "sectionId");

-- AddForeignKey
ALTER TABLE "PlanChange" ADD CONSTRAINT "PlanChange_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "CourseSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
