/* A login ID is who somebody is *to the app*, and it never changes just because
   their contact details do. An email can be replaced, added to or shared by two
   parents; the ID stays put, so nobody is locked out by a change of address.

   Stored lower-case and compared lower-case everywhere, because a phone keyboard
   capitalises the first letter of what it thinks is a name and "Elisa" must get in
   as "elisa". `@` is allowed only so that IDs created from a whole email address
   (see the migration that introduced them) remain valid. */

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._@-]{1,63}$/;

export const USERNAME_RULE =
  "A login ID is 2–64 letters, numbers, dots, dashes or underscores, starting with a letter or number.";

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(normalizeUsername(value));
}

/// A starting point taken from an email's local part — "jane.smith@…" gives
/// "jane.smith" — for when nobody has chosen one. Not unique; the caller decides
/// what to do on a clash.
export function suggestUsername(email: string): string {
  const local = email.split("@")[0] ?? "";
  const cleaned = local
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[^a-z0-9]+/, "");
  return cleaned.length >= 2 ? cleaned.slice(0, 64) : "user";
}

/// The first of base, base2, base3… that is not taken.
export async function firstFreeUsername(
  base: string,
  isTaken: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const start = normalizeUsername(base);
  if (!(await isTaken(start))) return start;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${start.slice(0, 60)}${n}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new Error("Could not find a free login ID");
}
