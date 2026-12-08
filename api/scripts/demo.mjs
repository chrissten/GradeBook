import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

/* `npm run demo` — a working GradeBook on this machine with nothing to install.
   It runs a real Postgres (the actual server binaries, kept under api/.devdb),
   applies the migrations, seeds the demo school on first run, and serves the API
   and the built web app together on one port.

   This is for trying the app and comparing it against SchoolCues. It is not how
   it runs on Railway, where Postgres is a managed service. */

const here = dirname(fileURLToPath(import.meta.url));
const apiRoot = resolve(here, "..");
// DEMO_DATA_DIR runs a second, separate demo (its own database) beside the usual one, on its own
// PORT and PG_PORT.
const dataDir = process.env.DEMO_DATA_DIR ? resolve(process.env.DEMO_DATA_DIR) : join(apiRoot, ".devdb");
const secretFile = join(dataDir, "jwt-secret");
const PORT = Number(process.env.PORT ?? 3000);
const PG_PORT = Number(process.env.PG_PORT ?? 55432);

const fresh = !existsSync(dataDir);
mkdirSync(dataDir, { recursive: true });

// A stable secret, so signing in survives a restart of the demo.
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(48).toString("base64url"));

const postgres = new EmbeddedPostgres({
  databaseDir: join(dataDir, "pgdata"),
  user: "gradebook",
  password: "gradebook",
  port: PG_PORT,
  persistent: true,
  onLog: () => {},
});

if (fresh) {
  console.log("first run — initialising a local Postgres (this takes a moment)…");
  await postgres.initialise();
}

await postgres.start();

try {
  await postgres.createDatabase("gradebook");
} catch {
  // Already there from a previous run, which is the normal case.
}

const databaseUrl = `postgresql://gradebook:gradebook@localhost:${PG_PORT}/gradebook`;

process.env.DATABASE_URL = databaseUrl;
process.env.JWT_SECRET = readFileSync(secretFile, "utf8").trim();
process.env.PORT = String(PORT);
process.env.NODE_ENV = process.env.NODE_ENV ?? "development";
process.env.CORS_ORIGINS = `http://localhost:5173,http://localhost:${PORT}`;
process.env.APP_URL = `http://localhost:${PORT}`;
// The digest sweep stays off: a demo should never try to email anybody.
process.env.ENABLE_SCHEDULER = "false";

const run = (command) =>
  execSync(command, { cwd: apiRoot, stdio: "inherit", env: { ...process.env } });

console.log("applying migrations…");
run("npx prisma migrate deploy");

console.log("seeding (skipped if a school already exists)…");
run("npx tsx prisma/seed.ts");

// Run through tsx (see the `demo` script), so this resolves to src/app.ts.
const { buildApp } = await import("../src/app.js");
const app = await buildApp();
await app.listen({ port: PORT, host: "0.0.0.0" });

console.log(`
  GradeBook is running.

    App   http://localhost:${PORT}
    API   http://localhost:${PORT}/docs
    DB    ${databaseUrl}

  Sign in with one of the seeded accounts — they are printed above.
  Ctrl+C stops the app and the database.
`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    console.log("\nstopping…");
    await app.close().catch(() => {});
    await postgres.stop().catch(() => {});
    process.exit(0);
  });
}
