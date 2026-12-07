import { describe, expect, it } from "vitest";
import { formatSlot, isOfferedSlot, upcomingSlots, zonedToUtc } from "@/lib/slots";
import { normalizeUsPhone } from "@/lib/phone";

const hours = { mon: ["11:00", "16:30"], tue: ["11:00"], sat: ["10:00"] };

describe("pickup slots", () => {
  it("converts Central time with daylight saving", () => {
    expect(zonedToUtc(2026, 12, 8, 11, 0, "America/Chicago").toISOString()).toBe("2026-12-08T17:00:00.000Z");
    expect(zonedToUtc(2026, 7, 7, 11, 0, "America/Chicago").toISOString()).toBe("2026-07-07T16:00:00.000Z");
  });
  it("starts tomorrow and follows store hours", () => {
    const now = new Date("2026-12-07T15:00:00Z"); // Monday 9:00 AM Central
    const slots = upcomingSlots(hours, "America/Chicago", now).map((d) => formatSlot(d, "America/Chicago"));
    expect(slots[0]).toBe("Tue, Dec 8, 11:00 AM");
    expect(slots).toContain("Sat, Dec 12, 10:00 AM");
    expect(slots).toContain("Mon, Dec 14, 4:30 PM");
    expect(slots.some((s) => s.startsWith("Wed"))).toBe(false);
  });
  it("accepts only offered slots", () => {
    const now = new Date("2026-12-07T15:00:00Z");
    expect(isOfferedSlot("2026-12-08T17:00:00.000Z", hours, "America/Chicago", now)).toBe(true);
    expect(isOfferedSlot("2026-12-08T18:00:00.000Z", hours, "America/Chicago", now)).toBe(false);
    expect(isOfferedSlot("not a date", hours, "America/Chicago", now)).toBe(false);
  });
});

describe("phone numbers", () => {
  it("normalizes US numbers", () => {
    expect(normalizeUsPhone("(319) 555-0142")).toBe("+13195550142");
    expect(normalizeUsPhone("1-319-555-0142")).toBe("+13195550142");
    expect(normalizeUsPhone("555-0142")).toBeNull();
    expect(normalizeUsPhone("(019) 555-0142")).toBeNull();
  });
});
