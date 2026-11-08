/* The school's clock. Every schedule in the app ("Monday at noon", "the 16:00
   digest") is read in the school's own timezone, never the server's. */

/// A day stamp in the school's own timezone (YYYY-MM-DD). It keys notifications so a
/// sweep that runs twice cannot send the same thing twice on the same day.
export function dayStamp(timezone: string, at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export function localHour(timezone: string, at = new Date()) {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hour12: false }).format(
      at,
    ),
  );
}

/// 0 = Sunday ... 6 = Saturday, on the school's clock.
export function localWeekday(timezone: string, at = new Date()) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(at);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}
