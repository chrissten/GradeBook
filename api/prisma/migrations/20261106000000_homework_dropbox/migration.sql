-- CreateTable
CREATE TABLE "DropboxClass" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "instructorName" TEXT NOT NULL,
    "instructorEmail" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DropboxClass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DropboxSubmission" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentName" TEXT NOT NULL,
    "assignment" TEXT,
    "note" TEXT,
    "files" JSONB NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DropboxSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DropboxClass_name_key" ON "DropboxClass"("name");

-- CreateIndex
CREATE INDEX "DropboxSubmission_classId_createdAt_idx" ON "DropboxSubmission"("classId", "createdAt");

-- AddForeignKey
ALTER TABLE "DropboxSubmission" ADD CONSTRAINT "DropboxSubmission_classId_fkey" FOREIGN KEY ("classId") REFERENCES "DropboxClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The first class, for testing the page end to end. More are added with the
-- same three columns; a row is all it takes for a class to appear in the list.
INSERT INTO "DropboxClass" ("id", "name", "instructorName", "instructorEmail")
VALUES ('00000000-0000-4000-8000-000000000001', 'Introductory Physics', 'Mr Stehno', 'cstehno@diaclassical.org')
ON CONFLICT ("name") DO NOTHING;
