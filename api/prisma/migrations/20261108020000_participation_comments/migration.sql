-- CreateTable
CREATE TABLE "ParticipationComment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParticipationComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ParticipationComment_userId_sortOrder_idx" ON "ParticipationComment"("userId", "sortOrder");

-- AddForeignKey
ALTER TABLE "ParticipationComment" ADD CONSTRAINT "ParticipationComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
