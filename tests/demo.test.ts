import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notify", () => ({ deliver: vi.fn() }));
import { demoData, demoNoticeName, stockAfter, DEMO_BOOK_STARTED_DAYS_AGO, DEMO_DEFAULT_NAME } from "@/lib/demo";
import { bookTodos, lateFlags, multipleHandgunSales, openWeekdays, readDisposition, readEntry } from "@/lib/book";
import { needsAttention } from "@/lib/transfers";
import { pickupCheck } from "@/lib/safety";
import { isOfferedSlot } from "@/lib/slots";
import { addDays, localDate, daysBetween } from "@/lib/dates";
import { isAged, stockState } from "@/lib/inventory";
import { isOverdue } from "@/lib/tickets";
import type { BookEntry, Transfer } from "@/lib/types";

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

  // The sample book as the database would number it, with the order, ticket or item ids
  // standing in for the saved rows.
  const lines = plan.book.map((l, n) => ({
    ...l, id: `line-${n + 1}`, number: n + 1, store_id: "s", transfer_id: l.transfer, ticket_id: l.ticket, item_id: l.item,
    entered_by: OWNER, disposed_entered_by: l.disposed_on ? OWNER : null,
  })) as (BookEntry & (typeof plan.book)[number])[];
  const open = openWeekdays(HOURS);

  it("keeps a bound book that follows the book's own rules", () => {
    expect(lines.length).toBeGreaterThan(40);
    const entered = lines.map((l) => l.entered_at);
    expect(entered).toEqual([...entered].sort());
    const onHand = new Set<string>();
    for (const l of lines) {
      // Each line passes the same checks as one typed in by staff.
      const form = new FormData();
      for (const [k, v] of Object.entries(l)) if (typeof v === "string") form.set(k, v);
      if (l.brought_forward) form.set("carried", "on");
      const read = readEntry(form, today);
      expect(read, `line ${l.number}`).not.toHaveProperty("error");
      expect(l.serial).toMatch(/^DEMO/);
      expect(Date.parse(l.entered_at)).toBeLessThanOrEqual(now.getTime());
      expect(localDate(tz, new Date(l.entered_at)) >= l.acquired_on).toBe(true);
      if (l.disposed_on) {
        const out = new FormData();
        out.set("kind", l.disposed_kind!);
        out.set("disposed_on", l.disposed_on);
        out.set("name", l.disposed_to_name!);
        if (l.disposed_to_address) out.set("address", l.disposed_to_address);
        if (l.disposed_to_license) out.set("license", l.disposed_to_license);
        expect(readDisposition(out, today, l.acquired_on, false), `line ${l.number}`).not.toHaveProperty("error");
        expect(Date.parse(l.disposed_entered_at!)).toBeLessThanOrEqual(now.getTime());
      } else {
        // The same firearm is never on hand twice.
        const key = `${l.manufacturer.toLowerCase()}|${l.serial.toUpperCase()}`;
        expect(onHand.has(key)).toBe(false);
        onHand.add(key);
      }
      if (l.acquired_from_license) expect(l.acquired_from_license).toMatch(/^0-00-000-00-0A-\d{5}$/);
      for (const a of [l.acquired_from_address, l.disposed_to_address]) if (a) expect(a).toMatch(/, Anytown, IA 50000$/);
      // Tied to exactly one sample order, ticket or stock item that exists.
      expect([l.transfer, l.ticket, l.item].filter(Boolean)).toHaveLength(1);
      if (l.transfer) expect(plan.transfers.some((t) => t.row.customer_phone === l.transfer)).toBe(true);
      if (l.ticket) expect(plan.tickets.some((t) => t.row.customer_phone === l.ticket)).toBe(true);
      if (l.item) expect(plan.items.some((i) => i.row.sku === l.item && i.row.kind === "firearm")).toBe(true);
    }
    // Stock from before the electronic book started was brought forward from paper.
    const started = addDays(today, -DEMO_BOOK_STARTED_DAYS_AGO);
    for (const l of lines) expect(Boolean(l.brought_forward)).toBe(l.acquired_on < started);
    expect(lines.some((l) => l.brought_forward)).toBe(true);
    // Every pickup and every return from service is in the book.
    for (const { row: t } of plan.transfers.filter((x) => x.row.status === "done")) {
      expect(lines.find((l) => l.transfer === t.customer_phone)?.disposed_kind).toBe("sale");
    }
    for (const { row: k } of plan.tickets.filter((x) => x.row.status === "picked_up" && x.row.is_firearm)) {
      expect(lines.find((l) => l.ticket === k.customer_phone)?.disposed_kind).toBe("return");
    }
  });

  it("shows what the bound book catches: one due, one overdue, one late, a correction and a multiple sale", () => {
    const transferRows = plan.transfers.map((t) => ({ ...t.row, id: t.row.customer_phone, number: 1 }));
    const todos = bookTodos({
      storeId: "s", today, tz, open, startedOn: addDays(today, -DEMO_BOOK_STARTED_DAYS_AGO),
      transfers: transferRows,
      tickets: plan.tickets.map((t) => ({ ...t.row, id: t.row.customer_phone, number: 1 })),
      items: plan.items.map((i) => ({ ...i.row, id: i.row.sku, archived: false, quantity: stockAfter(i.moves, i.row.kind === "firearm")!,
        updated_at: i.moves[i.moves.length - 1].at })),
      entries: lines,
    });
    expect(todos.map((t) => t.action)).toEqual(["log", "log"]);
    expect(todos.filter((t) => t.overdue)).toHaveLength(1);
    expect(todos.every((t) => t.key.startsWith("t-"))).toBe(true);

    const late = lines.filter((l) => lateFlags(l, tz, open).acquisition);
    expect(late).toHaveLength(1);
    expect(late[0].transfer).toBeTruthy();
    expect(lines.filter((l) => lateFlags(l, tz, open).disposition)).toHaveLength(0);

    expect(plan.correction).not.toBeNull();
    const misread = lines.filter((l) => l.serial === plan.correction!.serial);
    expect(misread).toHaveLength(1);
    expect(misread[0].disposed_on).toBeNull();
    expect(plan.correction!.to).not.toBe(plan.correction!.serial);
    expect(lines.some((l) => l.serial === plan.correction!.to)).toBe(false);

    const groups = multipleHandgunSales(lines, open);
    expect(groups).toHaveLength(1);
    expect(groups[0].lines).toHaveLength(2);
    const sold = groups[0].lines.map((g) => lines.find((l) => l.id === g.id)!);
    expect(sold.some((l) => l.item) && sold.some((l) => l.transfer)).toBe(true);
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
