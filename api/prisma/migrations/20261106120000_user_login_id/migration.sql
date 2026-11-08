-- A login ID, separate from the email, so changing or adding an address never
-- touches how somebody signs in.

ALTER TABLE "User" ADD COLUMN "username" TEXT;

-- Existing accounts keep working untouched: the app still lets them sign in with
-- their email. Each is given the part of its email before the "@" as an ID
-- ("jane.smith@school.org" -> "jane.smith"). Where two accounts would get the same
-- one, the earliest keeps it and the rest get their whole email address, which an
-- administrator can shorten. A whole email cannot clash with a local part, because
-- local parts here never contain "@".
WITH base AS (
  SELECT "id", "createdAt", lower("email") AS full_email,
         regexp_replace(lower(split_part("email", '@', 1)), '[^a-z0-9._-]', '', 'g') AS local_part
  FROM "User"
), ranked AS (
  SELECT "id", full_email, local_part,
         row_number() OVER (PARTITION BY local_part ORDER BY "createdAt", "id") AS n
  FROM base
)
UPDATE "User" u
SET "username" = CASE WHEN r.local_part <> '' AND r.n = 1 THEN r.local_part ELSE r.full_email END
FROM ranked r
WHERE u."id" = r."id";

ALTER TABLE "User" ALTER COLUMN "username" SET NOT NULL;

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- An email is where we reach someone, not who they are: two parents may share one.
DROP INDEX "User_email_key";
CREATE INDEX "User_email_idx" ON "User"("email");
