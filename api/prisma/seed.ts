import { PrismaClient } from "@prisma/client";
import { seedDemoSchool } from "../src/lib/demoSeed.js";

/// `npm run prisma:seed` — the demo school, for a development database.
const prisma = new PrismaClient();

seedDemoSchool(prisma)
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
