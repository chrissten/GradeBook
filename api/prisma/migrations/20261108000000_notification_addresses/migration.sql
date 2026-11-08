-- CreateTable
CREATE TABLE "NotificationAddress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeSentAt" TIMESTAMP(3),
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationAddress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NotificationAddress_userId_idx" ON "NotificationAddress"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationAddress_userId_email_key" ON "NotificationAddress"("userId", "email");

-- AddForeignKey
ALTER TABLE "NotificationAddress" ADD CONSTRAINT "NotificationAddress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
