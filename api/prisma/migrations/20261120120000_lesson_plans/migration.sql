-- CreateEnum
CREATE TYPE "PlanItemKind" AS ENUM ('TOPIC', 'ACTIVITY', 'TEST', 'READ', 'REVIEW', 'WRITE', 'PREPARE', 'WORK', 'CHECK', 'DUE', 'NOTE');

-- CreateTable
CREATE TABLE "PlanDay" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "noClass" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanItem" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "PlanItemKind" NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "scope" TEXT,
    "notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "workId" TEXT,

    CONSTRAINT "PlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanWork" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanSnippet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PlanSnippet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanDay_sectionId_date_key" ON "PlanDay"("sectionId", "date");

-- CreateIndex
CREATE INDEX "PlanItem_dayId_position_idx" ON "PlanItem"("dayId", "position");

-- CreateIndex
CREATE INDEX "PlanItem_workId_idx" ON "PlanItem"("workId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanWork_sectionId_title_key" ON "PlanWork"("sectionId", "title");

-- CreateIndex
CREATE INDEX "PlanSnippet_userId_sortOrder_idx" ON "PlanSnippet"("userId", "sortOrder");

-- AddForeignKey
ALTER TABLE "PlanDay" ADD CONSTRAINT "PlanDay_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "CourseSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "PlanDay"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_workId_fkey" FOREIGN KEY ("workId") REFERENCES "PlanWork"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanWork" ADD CONSTRAINT "PlanWork_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "CourseSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanSnippet" ADD CONSTRAINT "PlanSnippet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

