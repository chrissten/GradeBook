import test from "node:test";
import assert from "node:assert/strict";
import type { User } from "@prisma/client";

/* oidc.ts reads the validated environment when it loads, so give it throwaway
   values first; nothing here touches a database. */
process.env.DATABASE_URL ??= "postgresql://test";
process.env.JWT_SECRET ??= "x".repeat(32);
const { AWS_TAGS_CLAIM, awsTagClaims } = await import("./oidc.js");

/* AWS turns this claim into the session tag a bucket policy checks, so its exact
   shape matters: principal_tags -> { role: [one value] }. */

const teacher = { role: "TEACHER" } as User;

test("profile scope gets the AWS role tag", () => {
  assert.deepEqual(awsTagClaims(teacher, "openid profile email"), {
    [AWS_TAGS_CLAIM]: { principal_tags: { role: ["TEACHER"] } },
  });
});

test("an app that did not ask for profile is not told the role", () => {
  assert.deepEqual(awsTagClaims(teacher, "openid email"), {});
});
