-- The school's own grade-code vocabulary (head of school, 2026-11-07):
--   MWP MWA MUR INC REDO count as zero, ABS and EX leave the average alone, GP waits
--   in the teacher's queue.
--
-- Existing schools keep their data. Where a built-in code has an equivalent it is
-- renamed IN PLACE, so every mark already recorded follows it and no average moves:
--     M Missing -> MWP      A Absent -> ABS      Ex Excused -> EX
--     P Pending -> GP       I Incomplete -> INC
-- The one deliberate change is INC: it used to wait outside the average and now
-- counts as zero, as the school specified. "Late" has no equivalent (late work is
-- handed in with points on top of MWP, which carries the penalty), so it is switched
-- off rather than deleted: marks that use it stay readable.
--
-- A school that already has a code with the new name is left alone for that one.

-- INC used to be PENDING. Marks sitting in the follow-up queue under it stop
-- being "pending" now that the code counts as a zero.
UPDATE "Score" s
SET "isPending" = false, "pendingSince" = NULL
FROM "GradeCode" g
WHERE s."codeId" = g."id"
  AND g."code" = 'I' AND g."label" = 'Incomplete' AND g."treatment" = 'PENDING'
  AND s."points" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'INC'
  );

UPDATE "GradeCode" g
SET "code" = 'MWP',
    "label" = CASE WHEN g."label" = 'Missing' THEN 'Missing work — present' ELSE g."label" END,
    "penaltyPercent" = COALESCE(g."penaltyPercent", 10),
    "isSystem" = true,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE g."code" = 'M' AND g."isSystem" = true
  AND NOT EXISTS (SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'MWP');

UPDATE "GradeCode" g
SET "code" = 'ABS',
    "label" = CASE WHEN g."label" = 'Absent' THEN 'Absent — no make-up' ELSE g."label" END,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE g."code" = 'A' AND g."isSystem" = true
  AND NOT EXISTS (SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'ABS');

UPDATE "GradeCode" g
SET "code" = 'EX', "updatedAt" = CURRENT_TIMESTAMP
WHERE g."code" = 'Ex' AND g."isSystem" = true
  AND NOT EXISTS (SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'EX');

UPDATE "GradeCode" g
SET "code" = 'GP',
    "label" = CASE WHEN g."label" = 'Pending' THEN 'Grade pending' ELSE g."label" END,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE g."code" = 'P' AND g."isSystem" = true
  AND NOT EXISTS (SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'GP');

UPDATE "GradeCode" g
SET "code" = 'INC',
    "treatment" = CASE WHEN g."treatment" = 'PENDING' THEN 'ZERO'::"CodeTreatment" ELSE g."treatment" END,
    "isSystem" = true,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE g."code" = 'I' AND g."label" = 'Incomplete'
  AND NOT EXISTS (SELECT 1 FROM "GradeCode" o WHERE o."schoolId" = g."schoolId" AND o."code" = 'INC');

-- Late is superseded by MWP + points.
UPDATE "GradeCode"
SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'L' AND "label" = 'Late' AND "isSystem" = false;

-- Whatever is still missing from the set of eight, for every school.
INSERT INTO "GradeCode"
  ("id", "schoolId", "code", "label", "treatment", "color", "penaltyPercent", "isSystem", "isActive", "position", "updatedAt")
SELECT gen_random_uuid()::text, s."id", d."code", d."label", d."treatment"::"CodeTreatment", d."color",
       d."penalty", true, true, d."position", CURRENT_TIMESTAMP
FROM "School" s
CROSS JOIN (VALUES
  ('MWP',  'Missing work — present', 'ZERO',     '#dc2626', 10::numeric, 1),
  ('MWA',  'Missing work — absent',  'ZERO',     '#ea580c', NULL::numeric, 2),
  ('MUR',  'Make-up required',       'ZERO',     '#c026d3', NULL::numeric, 3),
  ('INC',  'Incomplete',             'ZERO',     '#0891b2', NULL::numeric, 4),
  ('REDO', 'Redo required',          'ZERO',     '#b45309', NULL::numeric, 5),
  ('ABS',  'Absent — no make-up',    'EXCLUDED', '#f59e0b', NULL::numeric, 6),
  ('GP',   'Grade pending',          'PENDING',  '#7c3aed', NULL::numeric, 7),
  ('EX',   'Excused',                'EXCLUDED', '#64748b', NULL::numeric, 8)
) AS d("code", "label", "treatment", "color", "penalty", "position")
ON CONFLICT ("schoolId", "code") DO NOTHING;

-- Put the eight in the order the school wrote them, ahead of any custom codes.
UPDATE "GradeCode" g
SET "position" = d."position"
FROM (VALUES ('MWP',1),('MWA',2),('MUR',3),('INC',4),('REDO',5),('ABS',6),('GP',7),('EX',8))
  AS d("code", "position")
WHERE g."code" = d."code" AND g."isSystem" = true;
