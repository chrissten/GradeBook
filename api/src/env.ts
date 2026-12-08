import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default("0.0.0.0"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),

  // Comma-separated list of allowed browser origins; a mobile client sends no Origin.
  CORS_ORIGINS: z.string().default("http://localhost:5173"),

  /// Where the app lives, for links inside digest emails.
  APP_URL: z.string().default("http://localhost:5173"),

  /// Email goes out through Amazon SES (see lib/mailer.ts) and only when this is
  /// "true". Off by default so a development run, which may hold real AWS
  /// credentials, never emails a parent; the message is logged instead.
  SEND_EMAIL: z.enum(["true", "false"]).default("false"),
  /// Must be an address on a domain verified in SES (diaclassical.org).
  MAIL_FROM: z.string().default("DIA GradeBook <no-reply@diaclassical.org>"),

  /// Homework dropbox. Files go to this private S3 bucket and the instructor is
  /// told by SES. Credentials come from the standard AWS chain: AWS_PROFILE=DIA on
  /// a laptop, AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY on Railway. With no bucket
  /// configured the page still loads but refuses uploads, rather than pretending.
  AWS_REGION: z.string().default("us-east-2"),
  DROPBOX_BUCKET: z.string().optional(),
  /// Must be an address on a domain verified in SES.
  DROPBOX_MAIL_FROM: z.string().default("DIA Homework Dropbox <no-reply@ducinaltum.academy>"),

  /// Admissions documents (learning plans, report cards, evaluations). A private bucket of their
  /// own is better, since these are the most sensitive files the school keeps; left unset, they go
  /// to DROPBOX_BUCKET under admissions/. With neither, development keeps them under api/.devdb.
  ADMISSIONS_BUCKET: z.string().optional(),

  /// Single sign-on for the school's other apps. An RSA private key (PEM, or the
  /// PEM base64-encoded to keep it on one line) that signs the ID tokens other apps
  /// verify. Without it, production refuses to sign anyone in to another app; in
  /// development a throwaway key is made on boot.
  OIDC_SIGNING_KEY: z.string().optional(),

  /// Fills a brand-new deployment with the demo school on boot, so an empty
  /// instance has something in it to look at. It does nothing once any school
  /// exists, and is meant to be turned off again once it has run.
  SEED_DEMO: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  /// The sweep that raises pending notifications. Off by default outside
  /// production so a local run does not email anyone.
  ENABLE_SCHEDULER: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export const env = parsed.data;

export const corsOrigins = env.CORS_ORIGINS.split(",")
  .map((o) => o.trim())
  .filter(Boolean);
