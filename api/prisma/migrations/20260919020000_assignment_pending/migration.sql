-- Work that has been handed in but not marked yet. Null means it is not sitting
-- on the teacher's desk; a timestamp is when it landed there, so the queue can
-- say how long it has been waiting.

-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN "pendingSince" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Assignment_pendingSince_idx" ON "Assignment"("pendingSince");
