import { describe, expect, it } from "vitest";
import { ACTIVITY_FILTERS, describeActivity } from "@/lib/activity";

const line = (action: string, detail: Record<string, unknown> = {}) => describeActivity({ action, detail });

describe("activity log lines", () => {
  it("describes transfers", () => {
    expect(line("transfer.created", { number: 1041 }).text).toBe("Booked transfer #1041");
    expect(line("transfer.updated", { number: 1041, from: "expected", to: "arrived" }).text).toBe("Transfer #1041: Waiting on shipment → On the shelf");
    expect(line("transfer.updated", { number: 1041, from: "arrived", to: "cancelled" }).text).toBe("Cancelled transfer #1041");
  });
  it("flags what an owner should look at", () => {
    expect(line("transfer.updated", { number: 7, nics_result: "denied" }).alert).toBe(true);
    expect(line("item.lost_stolen", { name: "Glock 19", serial: "ABC123" })).toEqual({ text: "Lost or stolen: Glock 19, serial ABC123", alert: true });
    expect(line("item.updated", { name: "Glock 19", changes: { serial: { from: "ABC123", to: "ABC128" } } }).alert).toBe(true);
    expect(line("store.updated", { changes: { require_mfa: false } }).alert).toBe(true);
    expect(line("member.two_step_reset", { email: "a@b.co" }).alert).toBe(true);
    expect(line("auth.two_step_failed").alert).toBe(true);
  });
  it("keeps routine lines quiet", () => {
    expect(line("store.updated", { changes: { require_mfa: true } })).toEqual({ text: "Settings: required two-step sign-in for everyone", alert: false });
    expect(line("item.stock", { name: "9mm FMJ", reason: "sold", delta: -2, quantity_after: 18 }).text).toBe("9mm FMJ: sold -2, 18 on hand");
    expect(line("ticket.updated", { number: 1002, from: "open", to: "ready" }).text).toBe("Service ticket #1002: Checked in → Ready for pickup");
    expect(line("auth.sign_in", { device: "Chrome on Windows", ip: "203.0.113.9" }).text).toBe("Signed in (Chrome on Windows, 203.0.113.9)");
  });
  it("describes the bound book", () => {
    expect(line("book.entered", { number: 12, manufacturer: "Glock", model: "19", serial: "ABC123", from: "Big Distributor" }).text)
      .toBe("Bound book line 12: received Glock 19, serial ABC123, from Big Distributor");
    expect(line("book.disposed", { number: 12, manufacturer: "Glock", model: "19", serial: "ABC123", kind: "sale", to: "Dee Dawson" }))
      .toEqual({ text: "Bound book line 12 (Glock 19, serial ABC123): sold to Dee Dawson", alert: false });
    expect(line("book.disposed", { number: 12, manufacturer: "Glock", model: "19", serial: "ABC123", kind: "lost_stolen", to: "Lost or stolen" }).alert).toBe(true);
    expect(line("book.corrected", { number: 12, fields: ["caliber"], reason: "typo" }))
      .toEqual({ text: 'Corrected bound book line 12: caliber ("typo")', alert: false });
    expect(line("book.corrected", { number: 12, fields: ["serial"], serial_changed: true, reason: "misread" }).alert).toBe(true);
    expect(line("book.corrected", { number: 12, fields: ["disposed_on", "disposed_entered_at"], disposition_removed: true, reason: "wrong line" }))
      .toEqual({ text: 'Removed the disposition of bound book line 12 ("wrong line")', alert: true });
    expect(line("book.linked", { number: 3, serial: "NSN", to: "transfer", target_number: 1042 }).text)
      .toBe("Linked bound book line 3 (serial NSN) to transfer #1042");
    expect(line("book.linked", { number: 4, serial: "X1", to: "item" }).text).toBe("Linked bound book line 4 (serial X1) to an inventory item");
    expect(line("store.updated", { changes: { book_enabled: true, book_started_at: "2026-12-09T00:00:00Z" } }).text)
      .toBe("Settings: made Caliber the store's bound book");
  });
  it("shows unknown actions as they are", () => {
    expect(line("something.new")).toEqual({ text: "something.new", alert: false });
  });
  it("files every kind of entry under a filter", () => {
    const prefixes = Object.values(ACTIVITY_FILTERS).flatMap((f) => f.prefixes);
    for (const a of ["transfer.created", "ticket.updated", "item.lost_stolen", "book.disposed", "member.added", "invite.sent", "store.updated", "auth.sign_in"]) {
      expect(prefixes.some((p) => a.startsWith(p))).toBe(true);
    }
  });
});
