import { describe, expect, it } from "vitest";
import {
  bucketSums, change, countSeries, median, monthStart, moveStats, niceTicks, period, pickupWeekdays, stockNow,
  ticketCategories, ticketStats, ticketsNow, topSellers, transferStats, transfersNow, weekStart,
  type ReportItem, type ReportMove, type ReportTicket, type ReportTransfer,
} from "@/lib/reports";

const TZ = "America/Chicago";
const TODAY = "2026-12-08"; // a Tuesday

describe("periods", () => {
  it("finds Mondays and month starts", () => {
    expect(weekStart("2026-12-08")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(monthStart("2026-12-08", -11)).toBe("2026-01-01");
    expect(monthStart("2026-03-31", -1)).toBe("2026-02-01");
    expect(monthStart("2026-12-08", -23)).toBe("2025-01-01");
  });
  it("splits the last 30 days into days", () => {
    const p = period("30", TODAY);
    expect(p).toMatchObject({ start: "2026-11-09", end: TODAY, unit: "day", previous: { start: "2026-10-10", end: "2026-11-08" } });
    expect(p.buckets).toHaveLength(30);
    expect(p.buckets.at(-1)).toMatchObject({ key: TODAY, partial: true });
    expect(p.buckets.filter((b) => b.partial)).toHaveLength(1);
  });
  it("splits 13 weeks into weeks starting Monday", () => {
    const p = period("90", TODAY);
    expect(p.start).toBe("2026-09-14");
    expect(p.buckets).toHaveLength(13);
    expect(p.buckets.at(-1)?.key).toBe("2026-12-07");
    expect(p.previous).toEqual({ start: "2026-06-15", end: "2026-09-13" });
  });
  it("splits 12 months into calendar months", () => {
    const p = period("365", TODAY);
    expect(p.start).toBe("2026-01-01");
    expect(p.buckets.map((b) => b.key)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(p.buckets[0].tip).toBe("January 2026");
    expect(p.previous).toEqual({ start: "2025-01-01", end: "2025-12-31" });
  });
  it("puts rows in the right bar by the store's calendar", () => {
    const p = period("30", TODAY);
    expect(bucketSums(p, [{ day: TODAY }, { day: TODAY, value: 2 }, { day: "2026-11-08" }, { day: null }]).at(-1)).toBe(3);
    // 9 pm on Dec 7 in Iowa is already Dec 8 in UTC.
    const c = countSeries(p, ["2026-12-08T03:00:00Z", "2026-12-08T15:00:00Z"], TZ);
    expect(c.at(-2)).toBe(1);
    expect(c.at(-1)).toBe(1);
  });
});

describe("math helpers", () => {
  it("takes medians", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
  it("compares with the previous window", () => {
    expect(change(10, 5)).toEqual({ dir: "up", pct: 100 });
    expect(change(5, 10)).toEqual({ dir: "down", pct: -50 });
    expect(change(3, 0)).toEqual({ dir: "up", pct: null });
    expect(change(0, 0)).toEqual({ dir: "flat", pct: null });
  });
  it("picks round axis ticks", () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(1)).toEqual([0, 1]);
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(13)).toEqual([0, 5, 10, 15]);
    expect(niceTicks(120)).toEqual([0, 50, 100, 150]);
  });
});

const tr = (p: Partial<ReportTransfer>): ReportTransfer => ({
  status: "expected", firearm_type: "handgun", booked_at: "2026-12-01T16:00:00Z", arrived_at: null, completed_at: null, fee_cents: 3000, fee_paid: false, ...p,
});

describe("transfer report", () => {
  const rows = [
    tr({ status: "done", arrived_at: "2026-12-02T16:00:00Z", completed_at: "2026-12-04T16:00:00Z", fee_paid: true }), // Fri
    tr({ status: "done", firearm_type: "long_gun", arrived_at: "2026-12-02T16:00:00Z", completed_at: "2026-12-06T16:00:00Z", fee_paid: false }), // Sun
    tr({ status: "cancelled" }),
    tr({ status: "arrived", arrived_at: "2026-12-07T16:00:00Z" }),
    tr({ status: "expected", booked_at: "2026-10-20T16:00:00Z" }), // previous window
  ];
  const p = period("30", TODAY);
  it("counts the window and the window before", () => {
    expect(transferStats(rows, p, TZ)).toEqual({ booked: 4, handguns: 3, cancelled: 1, pickedUp: 2, feesCents: 3000, medianShelfDays: 3 });
    expect(transferStats(rows, p.previous, TZ).booked).toBe(1);
  });
  it("shows what's waiting now", () => {
    expect(transfersNow(rows)).toEqual({ inbound: 1, onShelf: 1 });
  });
  it("counts pickups by weekday, Monday first", () => {
    expect(pickupWeekdays(rows, p, TZ)).toEqual([0, 0, 0, 0, 1, 0, 1]);
  });
});

const tk = (p: Partial<ReportTicket>): ReportTicket => ({
  status: "open", category: "repair", promised_on: null, final_cents: null, paid: false,
  received_at: "2026-12-01T16:00:00Z", ready_at: null, closed_at: null, ...p,
});

describe("service ticket report", () => {
  const rows = [
    tk({ status: "picked_up", final_cents: 8500, paid: true, promised_on: "2026-12-03", ready_at: "2026-12-03T16:00:00Z", closed_at: "2026-12-04T16:00:00Z" }),
    tk({ status: "picked_up", category: "cleaning", final_cents: 4000, paid: false, promised_on: "2026-12-02", ready_at: "2026-12-05T16:00:00Z", closed_at: "2026-12-06T16:00:00Z" }),
    tk({ status: "waiting_parts", category: "gunsmithing", promised_on: "2026-12-07" }),
    tk({ status: "ready", ready_at: "2026-12-07T16:00:00Z" }),
  ];
  const p = period("30", TODAY);
  it("adds up revenue, turnaround and on-time work", () => {
    expect(ticketStats(rows, p, TZ)).toEqual({
      opened: 4, pickedUp: 2, revenueCents: 12500, unpaid: 1, unpaidCents: 4000,
      medianTurnaroundDays: 4, promised: 2, onTime: 1,
    });
  });
  it("shows the shop right now", () => {
    expect(ticketsNow(rows, TODAY)).toEqual({ inShop: 1, waitingParts: 1, ready: 1, overdue: 1 });
  });
  it("ranks kinds of work", () => {
    expect(ticketCategories(rows, p, TZ).map((c) => [c.key, c.value])).toEqual([["repair", 2], ["cleaning", 1], ["gunsmithing", 1]]);
  });
});

const it_ = (p: Partial<ReportItem>): ReportItem => ({
  id: "x", name: "Item", kind: "part", quantity: 1, cost_cents: 100, price_cents: 200, reorder_point: null, received_on: "2026-12-01", archived: false, ...p,
});
const mv = (p: Partial<ReportMove>): ReportMove => ({ item_id: "a", delta: -1, reason: "sold", unit_cost_cents: null, at: "2026-12-05T16:00:00Z", ...p });

describe("inventory report", () => {
  const items = [
    it_({ id: "a", name: "9mm FMJ", kind: "ammunition", quantity: 40, cost_cents: 1500, price_cents: 2200, reorder_point: 50 }),
    it_({ id: "b", name: "Red dot", kind: "optic", quantity: 2, cost_cents: 25000, price_cents: 32000, received_on: "2026-01-02" }),
    it_({ id: "c", name: "Holster", kind: "accessory", quantity: 0, reorder_point: 1 }),
    it_({ id: "d", name: "Old stock", kind: "accessory", quantity: 5, archived: true }),
    it_({ id: "e", name: "Sling", kind: "accessory", quantity: 3, price_cents: null }),
  ];
  const byId = new Map(items.map((i) => [i.id, i]));
  it("values stock on the shelf, leaving out archived items", () => {
    const s = stockNow(items, TODAY);
    expect(s).toMatchObject({ units: 45, cost: 110300, retail: 152000, noCost: 0, noPrice: 1, low: 1, out: 1, aged: 1, agedCostCents: 50000 });
    expect(s.byKind.map((k) => [k.key, k.value])).toEqual([["ammunition", 60000], ["optic", 50000], ["accessory", 300]]);
  });
  it("counts sales at today's prices and shrink at recorded cost", () => {
    const moves = [
      mv({ item_id: "a", delta: -10 }),
      mv({ item_id: "e", delta: -1 }),
      mv({ item_id: "b", delta: -1, reason: "lost_stolen", unit_cost_cents: 24000 }),
      mv({ item_id: "a", delta: -2, reason: "damaged" }),
      mv({ item_id: "a", delta: 50, reason: "received" }),
      mv({ item_id: "a", delta: -3, reason: "used_in_repair" }),
      mv({ item_id: "a", delta: -99, at: "2026-10-20T16:00:00Z" }), // the 30 days before
    ];
    const p = period("30", TODAY);
    expect(moveStats(moves, byId, p, TZ)).toEqual({
      sold: 11, salesCents: 22000, unpriced: 1, received: 50, repairs: 3, shrink: 3, shrinkCents: 27000, lostStolen: 1,
    });
    expect(topSellers(moves, byId, p, TZ)).toEqual([{ key: "a", label: "9mm FMJ", value: 10 }, { key: "e", label: "Sling", value: 1 }]);
    expect(topSellers(moves, byId, p.previous, TZ)).toEqual([{ key: "a", label: "9mm FMJ", value: 99 }]);
  });
});
