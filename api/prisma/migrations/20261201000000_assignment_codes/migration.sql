-- Assignment IDs (2627_Alg2_5.1_Exercises): one stable name for each piece of homework in each
-- class, shared by the lesson plan, the gradebook and the homework dropbox. The IDs themselves are
-- filled in by the app (it backfills them when it starts); the rules for making one are in
-- api/src/lib/assignmentCode.ts, not here.

-- The class part of the ID.
ALTER TABLE "CourseSection" ADD COLUMN "idCode" TEXT;

-- A piece of work in the lesson plan, and the assignment the plan made from it.
ALTER TABLE "PlanWork" ADD COLUMN "code" TEXT;
ALTER TABLE "Assignment" ADD COLUMN "code" TEXT;

-- A hand-in remembers the ID it was filed under, and the child its typed name matched.
ALTER TABLE "DropboxSubmission" ADD COLUMN "assignmentCode" TEXT;
ALTER TABLE "DropboxSubmission" ADD COLUMN "studentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "PlanWork_sectionId_code_key" ON "PlanWork"("sectionId", "code");
CREATE UNIQUE INDEX "Assignment_gradebookId_code_key" ON "Assignment"("gradebookId", "code");
CREATE INDEX "DropboxSubmission_sectionId_assignmentCode_idx" ON "DropboxSubmission"("sectionId", "assignmentCode");
CREATE INDEX "DropboxSubmission_studentId_idx" ON "DropboxSubmission"("studentId");

-- AddForeignKey
ALTER TABLE "DropboxSubmission" ADD CONSTRAINT "DropboxSubmission_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;
