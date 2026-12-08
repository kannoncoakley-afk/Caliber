/**
 * Reports: plain numbers a shop owner can act on. Everything here is pure (no database
 * calls), so tests/reports.test.ts covers it. Days are YYYY-MM-DD in the store's time zone.
 */
import { addDays, daysBetween, localDate } from "@/lib/dates";
import { ITEM_KINDS, ITEM_KIND_LABEL, isAged, stockState, stockValue } from "@/lib/inventory";
import { OPEN_STATUSES, TICKET_CATEGORIES, TICKET_CATEGORY_LABEL, isOverdue } from "@/lib/tickets";
import type { InventoryItem, InventoryMove, Transfer, WorkTicket } from "@/lib/types";

export type RangeKey = "30" | "90" | "365";
export type Unit = "day" | "week" | "month";

export const RANGES: Record<RangeKey, { label: string; unit: Unit; previous: string }> = {
  "30": { label: "Last 30 days", unit: "day", previous: "the 30 days before" },
  "90": { label: "Last 13 weeks", unit: "week", previous: "the 13 weeks before" },
  "365": { label: "Last 12 months", unit: "month", previous: "the 12 months before" },
};

export const parseRange = (v: unknown): RangeKey => (v === "90" || v === "365" ? v : "30");

/** A span of whole days, both ends included. */
export interface Window { start: string; end: string }

export interface Bucket { key: string; axis: string; tip: string; partial: boolean }

export interface Period extends Window { unit: Unit; previous: Window; buckets: Bucket[] }

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const fmt = (day: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(utc(day));

/** Monday on or before the day. */
export function weekStart(day: string): string {
  return addDays(day, -((utc(day).getUTCDay() + 6) % 7));
}

/** The first of the month, n months from the month the day is in. */
export function monthStart(day: string, n = 0): string {
  const d = utc(`${day.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

export const inWindow = (day: string | null | undefined, w: Window) => !!day && day >= w.start && day <= w.end;

/** The bucket a day falls in. */
export function bucketOf(day: string, unit: Unit): string {
  return unit === "day" ? day : unit === "week" ? weekStart(day) : day.slice(0, 7);
}

/**
 * The days a report covers, ending today, split into bars: 30 days, 13 weeks starting on
 * Mondays, or 12 calendar months. The last bar is the current day, week or month so far.
 * The previous window is the same length just before, for the comparisons.
 */
export function period(range: RangeKey, today: string): Period {
  const unit = RANGES[range].unit;
  const buckets: Bucket[] = [];
  let start: string;
  let previous: Window;
  if (unit === "day") {
    start = addDays(today, -29);
    previous = { start: addDays(start, -30), end: addDays(start, -1) };
    for (let i = 0; i < 30; i++) {
      const d = addDays(start, i);
      buckets.push({ key: d, axis: fmt(d, { month: "short", day: "numeric" }), tip: fmt(d, { weekday: "short", month: "short", day: "numeric" }), partial: d === today });
    }
  } else if (unit === "week") {
    start = addDays(weekStart(today), -84);
    previous = { start: addDays(start, -91), end: addDays(start, -1) };
    for (let i = 0; i < 13; i++) {
      const d = addDays(start, i * 7);
      buckets.push({ key: d, axis: fmt(d, { month: "short", day: "numeric" }), tip: `Week of ${fmt(d, { month: "short", day: "numeric" })}`, partial: i === 12 });
    }
  } else {
    start = monthStart(today, -11);
    previous = { start: monthStart(today, -23), end: addDays(start, -1) };
    for (let i = 0; i < 12; i++) {
      const d = monthStart(today, i - 11);
      buckets.push({ key: d.slice(0, 7), axis: fmt(d, { month: "short" }), tip: fmt(d, { month: "long", year: "numeric" }), partial: i === 11 });
    }
  }
  return { start, end: today, unit, previous, buckets };
}

/** Sums values into the period's buckets. Rows outside the period are left out. */
export function bucketSums(p: Period, rows: { day: string | null; value?: number }[]): number[] {
  const at = new Map(p.buckets.map((b, i) => [b.key, i]));
  const out = p.buckets.map(() => 0);
  for (const r of rows) {
    if (!inWindow(r.day, p)) continue;
    const i = at.get(bucketOf(r.day!, p.unit));
    if (i !== undefined) out[i] += r.value ?? 1;
  }
  return out;
}

export function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Change against the previous window. No percentage when there was nothing before. */
export function change(now: number, before: number): { dir: "up" | "down" | "flat"; pct: number | null } {
  const dir = now > before ? "up" : now < before ? "down" : "flat";
  return { dir, pct: before > 0 ? Math.round(((now - before) / before) * 100) : null };
}

const day = (iso: string | null | undefined, tz: string) => (iso ? localDate(tz, new Date(iso)) : null);
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const WEEKDAY_NAMES = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"] as const;
const weekday = (d: string) => (utc(d).getUTCDay() + 6) % 7;

// Transfers ------------------------------------------------------------------

export type ReportTransfer = Pick<Transfer,
  "status" | "firearm_type" | "booked_at" | "arrived_at" | "completed_at" | "fee_cents" | "fee_paid">;

export function transferStats(rows: ReportTransfer[], w: Window, tz: string) {
  const booked = rows.filter((t) => inWindow(day(t.booked_at, tz), w));
  const done = rows.filter((t) => t.status === "done" && inWindow(day(t.completed_at, tz), w));
  return {
    booked: booked.length,
    handguns: booked.filter((t) => t.firearm_type === "handgun").length,
    cancelled: booked.filter((t) => t.status === "cancelled").length,
    pickedUp: done.length,
    feesCents: done.filter((t) => t.fee_paid).reduce((n, t) => n + t.fee_cents, 0),
    medianShelfDays: median(done.filter((t) => t.arrived_at).map((t) => days(t.arrived_at!, t.completed_at!))),
  };
}

/** Where transfers stand right now. */
export function transfersNow(rows: ReportTransfer[]) {
  return {
    inbound: rows.filter((t) => t.status === "expected").length,
    onShelf: rows.filter((t) => t.status === "arrived" || t.status === "scheduled").length,
  };
}

/** Completed pickups by day of the week, Monday first: when the counter is busiest. */
export function pickupWeekdays(rows: ReportTransfer[], w: Window, tz: string): number[] {
  const out = WEEKDAYS.map(() => 0);
  for (const t of rows) {
    const d = t.status === "done" ? day(t.completed_at, tz) : null;
    if (inWindow(d, w)) out[weekday(d!)]++;
  }
  return out;
}

// Service tickets ------------------------------------------------------------

export type ReportTicket = Pick<WorkTicket,
  "status" | "category" | "promised_on" | "final_cents" | "paid" | "received_at" | "ready_at" | "closed_at">;

export function ticketStats(rows: ReportTicket[], w: Window, tz: string) {
  const opened = rows.filter((t) => inWindow(day(t.received_at, tz), w));
  const done = rows.filter((t) => t.status === "picked_up" && inWindow(day(t.closed_at, tz), w));
  const finished = rows.filter((t) => t.ready_at && inWindow(day(t.ready_at, tz), w));
  const promised = finished.filter((t) => t.promised_on);
  const unpaid = done.filter((t) => !t.paid && (t.final_cents ?? 0) > 0);
  return {
    opened: opened.length,
    pickedUp: done.length,
    revenueCents: done.reduce((n, t) => n + (t.final_cents ?? 0), 0),
    unpaid: unpaid.length,
    unpaidCents: unpaid.reduce((n, t) => n + (t.final_cents ?? 0), 0),
    medianTurnaroundDays: median(finished.map((t) => days(t.received_at, t.ready_at!))),
    promised: promised.length,
    onTime: promised.filter((t) => day(t.ready_at, tz)! <= t.promised_on!).length,
  };
}

/** Where service work stands right now. */
export function ticketsNow(rows: ReportTicket[], today: string) {
  return {
    inShop: rows.filter((t) => OPEN_STATUSES.includes(t.status)).length,
    waitingParts: rows.filter((t) => t.status === "waiting_parts").length,
    ready: rows.filter((t) => t.status === "ready").length,
    overdue: rows.filter((t) => isOverdue(t, today)).length,
  };
}

/** Tickets opened in the window by kind of work, most first. Kinds with none are left out. */
export function ticketCategories(rows: ReportTicket[], w: Window, tz: string) {
  return TICKET_CATEGORIES
    .map((c) => ({ key: c, label: TICKET_CATEGORY_LABEL[c], value: rows.filter((t) => t.category === c && inWindow(day(t.received_at, tz), w)).length }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

// Inventory ------------------------------------------------------------------

export type ReportItem = Pick<InventoryItem,
  "id" | "name" | "kind" | "quantity" | "cost_cents" | "price_cents" | "reorder_point" | "received_on" | "archived">;
export type ReportMove = Pick<InventoryMove, "item_id" | "delta" | "reason" | "unit_cost_cents" | "at">;

/** Stock on the shelf right now. Archived items are left out. */
export function stockNow(items: ReportItem[], today: string) {
  const live = items.filter((i) => !i.archived);
  const aged = live.filter((i) => isAged(i, today));
  const byKind = ITEM_KINDS
    .map((k) => {
      const of = live.filter((i) => i.kind === k && i.quantity > 0);
      return { key: k, label: ITEM_KIND_LABEL[k], value: of.reduce((n, i) => n + (i.cost_cents ?? 0) * i.quantity, 0), items: of.length };
    })
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return {
    ...stockValue(live),
    low: live.filter((i) => stockState(i) === "low").length,
    out: live.filter((i) => i.reorder_point != null && stockState(i) === "out").length,
    aged: aged.length,
    agedCostCents: aged.reduce((n, i) => n + (i.cost_cents ?? 0) * i.quantity, 0),
    oldestDays: aged.length ? Math.max(...aged.map((i) => daysBetween(i.received_on, today))) : 0,
    byKind,
  };
}

/**
 * Stock movement in the window. Sales are estimated at today's prices: a sale isn't rung
 * up in Caliber, so this is units sold times the current price. Shrink uses the cost
 * recorded with each move.
 */
export function moveStats(moves: ReportMove[], items: Map<string, ReportItem>, w: Window, tz: string) {
  let sold = 0, salesCents = 0, unpriced = 0, received = 0, repairs = 0, shrink = 0, shrinkCents = 0, lostStolen = 0;
  for (const m of moves) {
    if (!inWindow(day(m.at, tz), w)) continue;
    const item = items.get(m.item_id);
    const units = Math.abs(m.delta);
    if (m.reason === "sold") {
      sold += units;
      if (item?.price_cents != null) salesCents += units * item.price_cents; else unpriced += units;
    } else if (m.reason === "received") received += units;
    else if (m.reason === "used_in_repair") repairs += units;
    else if (m.reason === "damaged" || m.reason === "lost_stolen") {
      shrink += units;
      shrinkCents += units * (m.unit_cost_cents ?? item?.cost_cents ?? 0);
      if (m.reason === "lost_stolen") lostStolen += units;
    }
  }
  return { sold, salesCents, unpriced, received, repairs, shrink, shrinkCents, lostStolen };
}

/** Items with the most units sold in the window. */
export function topSellers(moves: ReportMove[], items: Map<string, ReportItem>, w: Window, tz: string, limit = 8) {
  const units = new Map<string, number>();
  for (const m of moves) {
    if (m.reason === "sold" && inWindow(day(m.at, tz), w)) units.set(m.item_id, (units.get(m.item_id) ?? 0) + Math.abs(m.delta));
  }
  return [...units]
    .map(([id, value]) => ({ key: id, label: items.get(id)?.name ?? "Deleted item", value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
    .slice(0, limit);
}

/** Units sold per bar of the period. */
export function soldSeries(p: Period, moves: ReportMove[], tz: string): number[] {
  return bucketSums(p, moves.filter((m) => m.reason === "sold").map((m) => ({ day: day(m.at, tz), value: Math.abs(m.delta) })));
}

/** A count per bar from timestamps, e.g. transfers booked or tickets opened. */
export function countSeries(p: Period, stamps: (string | null)[], tz: string): number[] {
  return bucketSums(p, stamps.map((s) => ({ day: day(s, tz) })));
}

/** Round axis ticks from zero: 1, 2 or 5 times a power of ten, four steps or fewer. Counts step by whole numbers. */
export function niceTicks(max: number, whole = true): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const step = whole ? Math.max(1, Math.round(nice)) : nice;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks.length < 2 ? [0, step] : ticks;
}
