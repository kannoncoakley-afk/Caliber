import { describe, expect, it } from "vitest";
import { idCheckLabel, pickupCheck } from "@/lib/safety";

const wait = { allowDefaultProceed: false, today: "2026-04-20" };
const release = { allowDefaultProceed: true, today: "2026-04-20" };

describe("pickup safety check", () => {
  it("needs a recorded result", () => {
    expect(pickupCheck({}, wait)).toMatchObject({ ok: false, tone: "wait" });
  });

  it("blocks a denial no matter what", () => {
    expect(pickupCheck({ nics_result: "denied", nics_contacted_on: "2026-04-20" }, release)).toMatchObject({ ok: false, tone: "stop" });
  });

  it("accepts a qualifying permit without a NICS date", () => {
    expect(pickupCheck({ nics_result: "permit" }, wait).ok).toBe(true);
  });

  it("counts the 30 days from the day after the first contact (ATF's method)", () => {
    // Contacted March 21: day 1 is March 22, day 30 is April 20.
    const p = pickupCheck({ nics_result: "proceed", nics_contacted_on: "2026-03-21" }, { ...wait, today: "2026-04-20" });
    expect(p).toMatchObject({ ok: true, tone: "ok", goodThrough: "2026-04-20" });
    const late = pickupCheck({ nics_result: "proceed", nics_contacted_on: "2026-03-21" }, { ...wait, today: "2026-04-21" });
    expect(late).toMatchObject({ ok: false, tone: "stop" });
    expect(late.message).toMatch(/expired/);
  });

  it("needs the contact date and rejects one in the future", () => {
    expect(pickupCheck({ nics_result: "proceed" }, wait)).toMatchObject({ ok: false, tone: "wait" });
    expect(pickupCheck({ nics_result: "proceed", nics_contacted_on: "2026-04-21" }, wait)).toMatchObject({ ok: false, tone: "stop" });
  });

  it("holds a delayed check until a proceed when the store waits", () => {
    const c = { nics_result: "delayed" as const, nics_contacted_on: "2026-04-10", nics_transfer_date: "2026-04-15" };
    expect(pickupCheck(c, wait)).toMatchObject({ ok: false, tone: "wait" });
  });

  it("releases a delayed check only on or after the NICS transfer date when the owner allows it", () => {
    const c = { nics_result: "delayed" as const, nics_contacted_on: "2026-04-10" };
    expect(pickupCheck(c, release)).toMatchObject({ ok: false, tone: "wait" });
    expect(pickupCheck({ ...c, nics_transfer_date: "2026-04-21" }, release)).toMatchObject({ ok: false, tone: "wait" });
    expect(pickupCheck({ ...c, nics_transfer_date: "2026-04-20" }, release)).toMatchObject({ ok: true, tone: "ok" });
    // Still limited to the 30 days.
    expect(pickupCheck({ ...c, nics_transfer_date: "2026-04-15" }, { ...release, today: "2026-05-11" })).toMatchObject({ ok: false, tone: "stop" });
  });

  it("states the federal age and residency rules on the ID line", () => {
    expect(idCheckLabel("handgun")).toMatch(/21 or older.*lives in this state/);
    expect(idCheckLabel("long_gun")).toMatch(/18 or older/);
  });
});
