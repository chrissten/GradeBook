-- CreateEnum
CREATE TYPE "NoteKind" AS ENUM ('NOTE', 'STUDENT_CONVERSATION', 'PARENT_CONVERSATION', 'OTHER_CONVERSATION');

-- CreateEnum
CREATE TYPE "NoteAction" AS ENUM ('CREATED', 'EDITED', 'DELETED');

-- AlterTable
ALTER TABLE "School" ADD COLUMN     "teachersSeeAdminNotes" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "teachersSeeTeacherNotes" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StudentNote" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorRole" "Role" NOT NULL,
    "kind" "NoteKind" NOT NULL DEFAULT 'NOTE',
    "withWhom" TEXT,
    "body" TEXT NOT NULL,
    "noteDate" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentNoteEvent" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" "NoteAction" NOT NULL,
    "before" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentNoteEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentNote_studentId_noteDate_idx" ON "StudentNote"("studentId", "noteDate");

-- CreateIndex
CREATE INDEX "StudentNote_authorId_idx" ON "StudentNote"("authorId");

-- CreateIndex
CREATE INDEX "StudentNoteEvent_noteId_at_idx" ON "StudentNoteEvent"("noteId", "at");

-- AddForeignKey
ALTER TABLE "StudentNote" ADD CONSTRAINT "StudentNote_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNote" ADD CONSTRAINT "StudentNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNoteEvent" ADD CONSTRAINT "StudentNoteEvent_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "StudentNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNoteEvent" ADD CONSTRAINT "StudentNoteEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

