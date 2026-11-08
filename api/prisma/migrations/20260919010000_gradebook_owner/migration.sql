-- A template belongs to whoever made it until an administrator shares it, so a
-- teacher's private template is not readable by the whole staff room. Existing
-- rows keep a null owner: those stay administrator-only, which fails closed.

-- AlterTable
ALTER TABLE "Gradebook" ADD COLUMN "ownerId" TEXT;

-- CreateIndex
CREATE INDEX "Gradebook_ownerId_idx" ON "Gradebook"("ownerId");

-- AddForeignKey
ALTER TABLE "Gradebook" ADD CONSTRAINT "Gradebook_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
