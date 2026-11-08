-- The older standalone dropbox classes (Introductory Physics, Algebra II) named their
-- teacher by a single typed email address. A gradebook class names its teachers by
-- account (SectionTeacher), any number of them, so changing an email breaks nothing and
-- a class with two teachers notifies both.
--
-- This turns each active standalone class into a real class:
--   * the teacher is the account whose email was on the row (every active account with
--     that address, in the first matching account's school);
--   * a class of the same name in that school is reused and switched on, otherwise one
--     is created;
--   * submissions already handed in move to the class, so its teachers still see them;
--   * the standalone row is switched off, not deleted, and nothing reads it any more.
--
-- A class whose email matches no active account is left exactly as it is, with a warning:
-- nobody could be told about its homework, so it is not offered until an administrator
-- makes it a class and assigns a teacher.

DO $$
DECLARE
  dc RECORD;
  school_id TEXT;
  section_id TEXT;
  had_teachers BOOLEAN;
BEGIN
  FOR dc IN SELECT * FROM "DropboxClass" WHERE "isActive" LOOP
    SELECT u."schoolId" INTO school_id
    FROM "User" u
    WHERE u."isActive" AND lower(trim(u."email")) = lower(trim(dc."instructorEmail"))
    ORDER BY u."createdAt"
    LIMIT 1;

    IF school_id IS NULL THEN
      RAISE WARNING 'Dropbox class "%" has no account with the email %: left as it is', dc."name", dc."instructorEmail";
      CONTINUE;
    END IF;

    SELECT s."id" INTO section_id
    FROM "CourseSection" s
    WHERE s."schoolId" = school_id AND lower(s."name") = lower(dc."name")
    ORDER BY s."createdAt"
    LIMIT 1;

    IF section_id IS NULL THEN
      section_id := gen_random_uuid()::text;
      INSERT INTO "CourseSection" ("id", "schoolId", "name", "acceptsHomework", "updatedAt")
      VALUES (section_id, school_id, dc."name", true, CURRENT_TIMESTAMP);
    ELSE
      -- The class is offered in the dropbox today, so it stays offered.
      UPDATE "CourseSection"
      SET "acceptsHomework" = true, "isActive" = true, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = section_id;
    END IF;

    -- The first teacher is the lead only when the class had none.
    had_teachers := EXISTS (SELECT 1 FROM "SectionTeacher" t WHERE t."sectionId" = section_id);
    INSERT INTO "SectionTeacher" ("id", "sectionId", "teacherId", "isPrimary")
    SELECT gen_random_uuid()::text, section_id, m."id", (NOT had_teachers AND m.rn = 1)
    FROM (
      SELECT u."id", row_number() OVER (ORDER BY u."createdAt") AS rn
      FROM "User" u
      WHERE u."isActive" AND u."schoolId" = school_id
        AND lower(trim(u."email")) = lower(trim(dc."instructorEmail"))
    ) m
    ON CONFLICT ("sectionId", "teacherId") DO NOTHING;

    UPDATE "DropboxSubmission"
    SET "sectionId" = section_id, "classId" = NULL
    WHERE "classId" = dc."id";

    UPDATE "DropboxClass" SET "isActive" = false WHERE "id" = dc."id";
  END LOOP;
END
$$;
