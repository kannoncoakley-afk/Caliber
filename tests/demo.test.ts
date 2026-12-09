import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notify", () => ({ deliver: vi.fn() }));
import { demoData, demoNoticeName, stockAfter, DEMO_DEFAULT_NAME } from "@/lib/demo";
import { needsAttention } from "@/lib/transfers";
import { pickupCheck } from "@/lib/safety";
import { isOfferedSlot } from "@/lib/slots";
import { localDate, daysBetween } from "@/lib/dates";
import { isAged, stockState } from "@/lib/inventory";
import { isOverdue } from "@/lib/tickets";
import type { Transfer } from "@/lib/types";

const HOURS = { mon: ["11:00", "16:30"], tue: ["11:00", "16:30"], wed: ["11:00", "16:30"], thu: ["11:00", "16:30"], fri: ["11:00", "16:30"], sat: ["10:00", "13:00"] };
const OWNER = "11111111-1111-4111-8111-111111111111";
// A Wednesday afternoon, a Sunday morning and a Monday before opening, in two time zones.
const CASES: [string, string][] = [["2026-12-09T20:30:00Z", "America/Chicago"], ["2026-12-13T14:00:00Z", "America/New_York"], ["2026-12-14T13:05:00Z", "America/Chicago"]];

describe.each(CASES)("demo sample data at %s in %s", (iso, tz) => {
  const now = new Date(iso);
  const plan = demoData({ now, timezone: tz, noticeName: "Demo Store", pickupHours: HOURS, feeCents: 3500, ownerId: OWNER });
  const today = localDate(tz, now);
  const ts = (x: string | null) => (x ? Date.parse(x) : null);

  it("is the same every time for the same moment", () => {
    expect(demoData({ now, timezone: tz, noticeName: "Demo Store", pickupHours: HOURS, feeCents: 3500, ownerId: OWNER })).toEqual(plan);
  });

  it("uses only made-up contact details", () => {
    const people = [...plan.transfers.map((t) => t.row), ...plan.tickets.map((t) => t.row)];
    for (const p of people) {
      expect(p.customer_phone).toMatch(/^\+151555501\d\d$/);
      expect(p.customer_phone).not.toBe("+15155550100");
      if (p.customer_email) expect(p.customer_email).toMatch(/@example\.com$/);
      expect(p.sms_consent || p.customer_email).toBeTruthy();
      if (p.sms_consent) expect(p.sms_consent_at && p.sms_consent_source && p.sms_consent_text).toBeTruthy();
    }
    // Rows are matched back up by phone number after they're saved.
    expect(new Set(plan.transfers.map((t) => t.row.customer_phone)).size).toBe(plan.transfers.length);
    expect(new Set(plan.tickets.map((t) => t.row.customer_phone)).size).toBe(plan.tickets.length);
    for (const i of plan.items) if (i.row.serial) expect(i.row.serial).toMatch(/^DEMO/);
    for (const t of plan.tickets) if (t.row.serial) expect(t.row.serial).toMatch(/^DEMO/);
  });

  it("has transfers at every step, with dates in order and none in the future", () => {
    const statuses = new Set(plan.transfers.map((t) => t.row.status));
    expect([...statuses].sort()).toEqual(["arrived", "cancelled", "done", "expected", "scheduled"]);
    for (const { row: t, notices } of plan.transfers) {
      expect(ts(t.booked_at)!).toBeLessThan(now.getTime());
      if (t.arrived_at) expect(ts(t.arrived_at)!).toBeGreaterThanOrEqual(ts(t.booked_at)!);
      if (t.completed_at) expect(ts(t.completed_at)!).toBeGreaterThan(ts(t.arrived_at)!);
      for (const n of notices) expect(ts(n.at)!).toBeLessThan(now.getTime());
      if (t.status === "scheduled") expect(isOfferedSlot(t.pickup_at!, HOURS, tz, now)).toBe(true);
    }
    const booked = plan.transfers.map((t) => t.row.booked_at);
    expect(booked).toEqual([...booked].sort());
  });

  it("shows what the desk flags: a late shipment, a long wait on the shelf and a denial", () => {
    const rows = plan.transfers.map((t) => t.row as unknown as Transfer);
    const flagged = rows.filter((t) => needsAttention(t, now.getTime()));
    expect(flagged.some((t) => t.status === "expected")).toBe(true);
    expect(flagged.some((t) => t.status === "arrived" && !t.nics_result)).toBe(true);
    expect(rows.some((t) => t.nics_result === "denied" && t.status === "arrived")).toBe(true);
    expect(rows.some((t) => t.nics_result === "delayed" && t.status === "arrived")).toBe(true);
    expect(rows.some((t) => t.sms_opted_out_at)).toBe(true);
  });

  it("only closes pickups that pass the counter rules", () => {
    const done = plan.transfers.map((t) => t.row).filter((t) => t.status === "done");
    expect(done.length).toBeGreaterThanOrEqual(20);
    for (const t of done) {
      expect(Object.values(t.checklist).every(Boolean)).toBe(true);
      expect(t.fee_paid).toBe(true);
      const day = localDate(tz, new Date(t.completed_at!));
      expect(pickupCheck(t, { allowDefaultProceed: false, today: day }).ok).toBe(true);
      if (t.nics_contacted_on) expect(daysBetween(t.nics_contacted_on, day)).toBeLessThanOrEqual(30);
    }
    // Spread over the last 12 weeks, so the reports have something to show.
    const oldest = Math.min(...done.map((t) => ts(t.completed_at)!));
    expect((now.getTime() - oldest) / 86_400_000).toBeGreaterThan(70);
  });

  it("has service tickets at every step, with an overdue one", () => {
    expect(new Set(plan.tickets.map((t) => t.row.status))).toEqual(new Set(["open", "in_progress", "waiting_parts", "ready", "picked_up"]));
    for (const { row: t } of plan.tickets) {
      expect(t.assigned_to).toBe(OWNER);
      if (t.ready_at) expect(ts(t.ready_at)!).toBeGreaterThan(ts(t.received_at)!);
      if (t.closed_at) expect(ts(t.closed_at)!).toBeGreaterThan(ts(t.ready_at)!);
      if (t.status === "picked_up" && t.is_firearm) expect(t.returned_to_owner_checked).toBe(true);
      expect(ts(t.received_at)!).toBeLessThan(now.getTime());
    }
    expect(plan.tickets.some((t) => isOverdue(t.row, today))).toBe(true);
  });

  it("keeps stock real: never below zero, firearms one at a time, some low or out, some aged", () => {
    const after = plan.items.map((i) => ({ ...i.row, quantity: stockAfter(i.moves, i.row.kind === "firearm") }));
    for (const i of after) expect(i.quantity).not.toBeNull();
    for (const i of plan.items) for (const m of i.moves) expect(ts(m.at)!).toBeLessThan(now.getTime());
    const states = after.map((i) => stockState({ quantity: i.quantity!, reorder_point: i.reorder_point }));
    expect(states.some((s) => s !== "ok")).toBe(true);
    expect(after.some((i) => isAged({ quantity: i.quantity!, received_on: i.received_on }, today))).toBe(true);
    expect(plan.items.some((i) => i.moves.some((m) => m.reason === "damaged"))).toBe(true);
    expect(new Set(plan.items.map((i) => i.row.sku.toLowerCase())).size).toBe(plan.items.length);
    const sold = plan.items.flatMap((i) => i.moves).filter((m) => m.reason === "sold").length;
    expect(sold).toBeGreaterThan(80);
  });
});

describe("demo store name in texts", () => {
  it("leaves out firearm words", () => {
    expect(demoNoticeName("Ironwood Guns & Ammo")).toBe("Ironwood");
    expect(demoNoticeName("Guns and More")).toBe("More");
    expect(demoNoticeName("Smith Firearms")).toBe(DEMO_DEFAULT_NAME);
    expect(demoNoticeName("Prairie Outdoors")).toBe("Prairie Outdoors");
    expect(demoNoticeName("  ")).toBe(DEMO_DEFAULT_NAME);
    expect(demoNoticeName("A".repeat(60))).toHaveLength(40);
  });
});
