import cron from "node-cron";
import { buildApp } from "./app.js";
import { env } from "./env.js";
import { runPendingSweep } from "./lib/pending.js";
import { runFollowUpDigest, runWeeklyReports } from "./lib/alerts.js";
import { runPlanChangeNotices } from "./lib/planAlerts.js";
import { prisma } from "./lib/prisma.js";
import { seedDemoSchool } from "./lib/demoSeed.js";
import { backfillAssignmentCodes } from "./lib/assignmentCodeDb.js";

const app = await buildApp();

// A fresh deployment is empty, and an empty gradebook shows nothing at all. This
// fills it once, and never touches a database that already holds a school.
if (env.SEED_DEMO) {
  try {
    const result = await seedDemoSchool(prisma);
    app.log.info(result, "demo seed");
  } catch (error) {
    app.log.error({ err: error }, "demo seed failed");
  }
}

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

// Work that was there before assignment IDs existed gets one. Idempotent, and in the background:
// the server does not wait for it.
backfillAssignmentCodes(app.log).catch((error) => app.log.error({ err: error }, "assignment ID backfill failed"));

// The sweep runs hourly and decides for itself whose digest is due this hour, so
// teachers in different timezones — or with different preferred hours — are all
// served by one job.
if (env.ENABLE_SCHEDULER) {
  cron.schedule("5 * * * *", () => {
    runPendingSweep(app.log).catch((error) => app.log.error({ err: error }, "pending sweep failed"));
    // Each of these checks the school's clock itself (Monday and Wednesday noon,
    // Friday afternoon), so the hourly tick is all they need.
    runFollowUpDigest(app.log).catch((error) =>
      app.log.error({ err: error }, "follow-up digest failed"),
    );
    runWeeklyReports(app.log).catch((error) =>
      app.log.error({ err: error }, "weekly reports failed"),
    );
  });
  // Plan changes are announced once a class has been quiet for a few minutes, so this runs often.
  cron.schedule("*/5 * * * *", () => {
    runPlanChangeNotices(app.log).catch((error) =>
      app.log.error({ err: error }, "plan change notices failed"),
    );
  });
  app.log.info("pending digest scheduler enabled");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    process.exit(0);
  });
}
