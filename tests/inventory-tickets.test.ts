import { describe, expect, it } from "vitest";
import { exactScan, isAged, matchesSearch, signedDelta, stockState, stockValue } from "@/lib/inventory";
import { bookReminder, daysWaiting, isOverdue, nextStatuses } from "@/lib/tickets";
import type { InventoryItem, WorkTicket } from "@/lib/types";

const item = (p: Partial<InventoryItem>) => ({
  id: "i", name: "Item", brand: null, model: null, sku: null, upc: null, serial: null, caliber: null, location: null,
  quantity: 1, reorder_point: null, cost_cents: null, price_cents: null, received_on: "2026-12-01", archived: false, kind: "part", ...p,
}) as InventoryItem;

describe("stock changes", () => {
  it("signs the amount by reason", () => {
    expect(signedDelta("sold", 3)).toBe(-3);
    expect(signedDelta("sold", -3)).toBe(-3);
    expect(signedDelta("received", -2)).toBe(2);
    expect(signedDelta("other", -4)).toBe(-4);
  });
  it("rejects amounts and reasons that make no sense", () => {
    expect(signedDelta("sold", 0)).toBeNull();
    expect(signedDelta("sold", 1.5)).toBeNull();
    expect(signedDelta("sold", 100_001)).toBeNull();
    expect(signedDelta("opening", 5)).toBeNull();
    expect(signedDelta("count", 5)).toBeNull();
  });
});

describe("stock levels", () => {
  it("marks low and out against the reorder point", () => {
    expect(stockState(item({ quantity: 0 }))).toBe("out");
    expect(stockState(item({ quantity: 2, reorder_point: 2 }))).toBe("low");
    expect(stockState(item({ quantity: 3, reorder_point: 2 }))).toBe("ok");
    expect(stockState(item({ quantity: 1 }))).toBe("ok");
  });
  it("calls stock aged after 180 days on hand", () => {
    expect(isAged(item({ received_on: "2026-06-11" }), "2026-12-08")).toBe(true);
    expect(isAged(item({ received_on: "2026-06-12" }), "2026-12-08")).toBe(false);
    expect(isAged(item({ received_on: "2026-01-01", quantity: 0 }), "2026-12-08")).toBe(false);
  });
  it("values stock at cost and retail and counts the gaps", () => {
    const v = stockValue([
      item({ quantity: 2, cost_cents: 1000, price_cents: 1500 }),
      item({ quantity: 1, cost_cents: null, price_cents: 900 }),
      item({ quantity: 3, cost_cents: 200, price_cents: null }),
      item({ quantity: 0, cost_cents: 99999, price_cents: 99999 }),
    ]);
    expect(v).toEqual({ units: 6, cost: 2600, retail: 3900, noCost: 1, noPrice: 1 });
  });
});

describe("finding items", () => {
  const items = [
    item({ id: "a", name: "Glock 19 Gen 5", serial: "ABC123", location: "Case 2" }),
    item({ id: "b", name: "9mm FMJ 50 rd", upc: "012345678905", sku: "AMMO-9" }),
    item({ id: "c", name: "9mm JHP 20 rd", upc: "012345678912", sku: "ammo-9jhp" }),
  ];
  it("matches every word somewhere", () => {
    expect(matchesSearch(items[0], "glock case")).toBe(true);
    expect(matchesSearch(items[0], "glock safe")).toBe(false);
  });
  it("opens a scan only when it matches one item exactly", () => {
    expect(exactScan(items, "abc123")?.id).toBe("a");
    expect(exactScan(items, "012345678905")?.id).toBe("b");
    expect(exactScan(items, "AMMO-9JHP")?.id).toBe("c");
    expect(exactScan(items, "9mm")).toBeUndefined();
    expect(exactScan([...items, item({ id: "d", upc: "012345678905" })], "012345678905")).toBeUndefined();
  });
});

const ticket = (p: Partial<WorkTicket>) => ({
  status: "open", promised_on: null, ready_at: null, is_firearm: true, logged_in_book: false, received_at: "2026-12-08T15:00:00Z", ...p,
}) as WorkTicket;

describe("service tickets", () => {
  it("offers only forward status changes, and none once closed", () => {
    expect(nextStatuses("open")).toContain("ready");
    expect(nextStatuses("ready")).toEqual(["in_progress"]);
    expect(nextStatuses("picked_up")).toEqual([]);
    expect(nextStatuses("cancelled")).toEqual([]);
  });
  it("flags work past its promised date", () => {
    expect(isOverdue(ticket({ promised_on: "2026-12-07" }), "2026-12-08")).toBe(true);
    expect(isOverdue(ticket({ promised_on: "2026-12-08" }), "2026-12-08")).toBe(false);
    expect(isOverdue(ticket({ promised_on: "2026-12-07", status: "ready" }), "2026-12-08")).toBe(false);
    expect(isOverdue(ticket({}), "2026-12-08")).toBe(false);
  });
  it("counts whole days a finished job waits", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(daysWaiting(ticket({ status: "ready", ready_at: "2026-12-05T00:00:00Z" }), now)).toBe(3);
    expect(daysWaiting(ticket({ status: "in_progress", ready_at: null }), now)).toBe(0);
  });
  it("reminds staff about the bound book, by the store's calendar", () => {
    const tz = "America/Chicago";
    // 9 pm on Dec 7 in Iowa, though already Dec 8 in UTC: held overnight by Dec 8.
    expect(bookReminder(ticket({ received_at: "2026-12-08T03:00:00Z" }), "2026-12-08", tz)?.tone).toBe("alert");
    expect(bookReminder(ticket({ received_at: "2026-12-08T15:00:00Z" }), "2026-12-08", tz)?.tone).toBe("info");
    expect(bookReminder(ticket({ logged_in_book: true }), "2026-12-09", tz)).toBeNull();
    expect(bookReminder(ticket({ is_firearm: false }), "2026-12-09", tz)).toBeNull();
    expect(bookReminder(ticket({ status: "picked_up" }), "2026-12-09", tz)).toBeNull();
  });
});
