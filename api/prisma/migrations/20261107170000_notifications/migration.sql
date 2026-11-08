-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'MARK_ALERT';
ALTER TYPE "NotificationType" ADD VALUE 'SPECIAL_MARKS_DIGEST';
ALTER TYPE "NotificationType" ADD VALUE 'WEEKLY_PROGRESS';

-- AlterTable
ALTER TABLE "CourseSection" ADD COLUMN     "weeklyProgressReport" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN     "followUpDigest" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "markAlerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "weeklyReport" BOOLEAN NOT NULL DEFAULT true;

