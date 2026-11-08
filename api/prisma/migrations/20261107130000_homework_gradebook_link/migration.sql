-- A gradebook class opts in to the public homework dropbox.
ALTER TABLE "CourseSection" ADD COLUMN "acceptsHomework" BOOLEAN NOT NULL DEFAULT false;

-- A submission now belongs to a gradebook class (and, optionally, one of its
-- assignments) instead of only to a standalone dropbox class. Existing rows keep
-- their dropbox class.
ALTER TABLE "DropboxSubmission" ALTER COLUMN "classId" DROP NOT NULL;
ALTER TABLE "DropboxSubmission" ADD COLUMN "sectionId" TEXT;
ALTER TABLE "DropboxSubmission" ADD COLUMN "assignmentId" TEXT;

-- A teacher ticks a submission off as completed; it drops out of the default view.
ALTER TABLE "DropboxSubmission" ADD COLUMN "completedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "DropboxSubmission_sectionId_createdAt_idx" ON "DropboxSubmission"("sectionId", "createdAt");
CREATE INDEX "DropboxSubmission_assignmentId_idx" ON "DropboxSubmission"("assignmentId");

-- AddForeignKey
ALTER TABLE "DropboxSubmission" ADD CONSTRAINT "DropboxSubmission_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "CourseSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DropboxSubmission" ADD CONSTRAINT "DropboxSubmission_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
