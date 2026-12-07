const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Offset in ms between UTC and the given time zone at that instant. */
function tzOffset(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - instant;
}

/** Converts a wall-clock time in a time zone to a UTC instant (handles daylight saving). */
export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - tzOffset(guess, timeZone);
  t = guess - tzOffset(t, timeZone);
  return new Date(t);
}

/** The store's local calendar date for an instant. */
function localYmd(instant: Date, timeZone: string) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(instant).split("-").map(Number);
  return { y: p[0], m: p[1], d: p[2] };
}

/**
 * Upcoming pickup slots: starts tomorrow (store local time), skips days with no hours,
 * and returns at most `limit` slots across the next `days` days.
 */
export function upcomingSlots(
  hours: Record<string, string[]>, timeZone: string, now = new Date(), days = 7, limit = 12,
): Date[] {
  const out: Date[] = [];
  const today = localYmd(now, timeZone);
  for (let i = 1; i <= days && out.length < limit; i++) {
    const base = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const dow = DAYS[base.getUTCDay()];
    for (const hm of hours[dow] ?? []) {
      const match = /^(\d{1,2}):(\d{2})$/.exec(hm);
      if (!match) continue;
      out.push(zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), +match[1], +match[2], timeZone));
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** True when the instant is one of the store's offered slots (guards the public booking form). */
export function isOfferedSlot(iso: string, hours: Record<string, string[]>, timeZone: string, now = new Date()): boolean {
  const t = Date.parse(iso);
  return upcomingSlots(hours, timeZone, now, 14, 100).some((s) => s.getTime() === t);
}

export function formatSlot(d: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(d));
}
