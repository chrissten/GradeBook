-- A mark can be flagged late: the teacher types the points the work earned, and the school's
-- late penalty comes off them in the average.
ALTER TABLE "Score" ADD COLUMN "isLate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ScoreEvent" ADD COLUMN "fromLate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ScoreEvent" ADD COLUMN "toLate" BOOLEAN NOT NULL DEFAULT false;
-- A spreadsheet cell can say "9L" too; the approved row keeps it, like its points and code.
ALTER TABLE "ImportRow" ADD COLUMN "isLate" BOOLEAN NOT NULL DEFAULT false;

-- One late penalty for the school. It starts at whatever MWP (missing work, present) carries,
-- which is the penalty the school already set for late work, or 10% if there is none.
ALTER TABLE "School" ADD COLUMN "latePenaltyPercent" DECIMAL(5,2) NOT NULL DEFAULT 10;
UPDATE "School" s
SET "latePenaltyPercent" = c."penaltyPercent"
FROM "GradeCode" c
WHERE c."schoolId" = s."id" AND c."code" = 'MWP' AND c."penaltyPercent" IS NOT NULL;
