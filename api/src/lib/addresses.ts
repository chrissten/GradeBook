import { createHash, randomInt } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./prisma.js";
import { sendMail } from "./mailer.js";
import { badRequest, conflict, notFound } from "./errors.js";

/* Where a person's notifications go: the address on their account, plus any extra
   addresses they have added and proven are theirs. One list serves every kind of
   notification email. An extra address is only mailed after its owner types back
   the six-digit code sent to it, so the school's mail can't be aimed at a stranger. */

export const MAX_ADDRESSES = 5;
const CODE_MINUTES = 15;
const RESEND_SECONDS = 60;
const MAX_ATTEMPTS = 5;

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

/// The account address first, then every verified extra, without repeats.
export async function recipientsFor(userId: string, accountEmail: string): Promise<string[]> {
  const extras = await prisma.notificationAddress.findMany({
    where: { userId, verifiedAt: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { email: true },
  });
  const seen = new Set<string>();
  return [accountEmail, ...extras.map((e) => e.email)].filter((email) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/// Everywhere a class's teachers should be told about something: each teacher's
/// account address and confirmed extras, together, without repeats. A class with two
/// teachers reaches both; two teachers sharing an address reach it once.
export async function recipientsForTeachers(
  teachers: { id: string; email: string }[],
): Promise<string[]> {
  const lists = await Promise.all(teachers.map((t) => recipientsFor(t.id, t.email.trim())));
  const seen = new Set<string>();
  return lists.flat().filter((email) => {
    const key = email.toLowerCase();
    if (!email || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function sendCode(
  log: FastifyBaseLogger,
  address: { id: string; email: string },
  displayName: string,
) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.notificationAddress.update({
    where: { id: address.id },
    data: {
      codeHash: hash(code),
      codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
      codeSentAt: new Date(),
      codeAttempts: 0,
    },
  });
  const { sent } = await sendMail(
    {
      to: [address.email],
      subject: `Your GradeBook confirmation code: ${code}`,
      text:
        `${displayName} asked to receive GradeBook notifications at this address.\n\n` +
        `Confirmation code: ${code}\n\nIt works for ${CODE_MINUTES} minutes. ` +
        `If this wasn't you, ignore this email and nothing will be sent here.`,
    },
    log,
  );
  return sent;
}

export async function addAddress(
  log: FastifyBaseLogger,
  user: { id: string; email: string; firstName: string; lastName: string },
  rawEmail: string,
) {
  const email = normalizeEmail(rawEmail);
  if (email === user.email.toLowerCase()) {
    throw badRequest("That is already the email on your account, and it receives everything");
  }
  const existing = await prisma.notificationAddress.findUnique({
    where: { userId_email: { userId: user.id, email } },
  });
  if (existing) throw conflict("That address is already on your list");
  const count = await prisma.notificationAddress.count({ where: { userId: user.id } });
  if (count >= MAX_ADDRESSES) throw badRequest(`You can add up to ${MAX_ADDRESSES} extra addresses`);

  const address = await prisma.notificationAddress.create({ data: { userId: user.id, email } });
  const emailed = await sendCode(log, address, `${user.firstName} ${user.lastName}`);
  return { address, emailed };
}

export async function resendCode(
  log: FastifyBaseLogger,
  user: { id: string; firstName: string; lastName: string },
  id: string,
) {
  const address = await prisma.notificationAddress.findFirst({ where: { id, userId: user.id } });
  if (!address) throw notFound("Address");
  if (address.verifiedAt) throw badRequest("That address is already confirmed");
  if (address.codeSentAt && Date.now() - address.codeSentAt.getTime() < RESEND_SECONDS * 1000) {
    throw conflict("A code was just sent. Give it a minute, then try again");
  }
  return sendCode(log, address, `${user.firstName} ${user.lastName}`);
}

export async function verifyAddress(userId: string, id: string, rawCode: string) {
  const address = await prisma.notificationAddress.findFirst({ where: { id, userId } });
  if (!address) throw notFound("Address");
  if (address.verifiedAt) return address;
  if (!address.codeHash || !address.codeExpiresAt || address.codeExpiresAt < new Date()) {
    throw badRequest("That code has expired. Ask for a new one");
  }
  if (address.codeAttempts >= MAX_ATTEMPTS) {
    throw badRequest("Too many wrong tries. Ask for a new code");
  }
  if (hash(rawCode.trim()) !== address.codeHash) {
    await prisma.notificationAddress.update({
      where: { id },
      data: { codeAttempts: { increment: 1 } },
    });
    throw badRequest("That code isn't right");
  }
  return prisma.notificationAddress.update({
    where: { id },
    data: { verifiedAt: new Date(), codeHash: null, codeExpiresAt: null, codeAttempts: 0 },
  });
}
