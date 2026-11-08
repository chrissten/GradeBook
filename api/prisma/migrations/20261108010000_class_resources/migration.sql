-- CreateEnum
CREATE TYPE "ResourceKind" AS ENUM ('LINK', 'FILE');

-- CreateTable
CREATE TABLE "ClassResource" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "kind" "ResourceKind" NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "fileKey" TEXT,
    "fileName" TEXT,
    "contentType" TEXT,
    "sizeBytes" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "visibleToFamilies" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassResource_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassResource_sectionId_sortOrder_idx" ON "ClassResource"("sectionId", "sortOrder");

-- AddForeignKey
ALTER TABLE "ClassResource" ADD CONSTRAINT "ClassResource_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "CourseSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
