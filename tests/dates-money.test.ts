import { describe, expect, it } from "vitest";
import { addDays, daysBetween, formatDay, isDateString, localDate } from "@/lib/dates";
import { formatMoney, formatMoneyShort, parseCents } from "@/lib/money";

describe("headline amounts", () => {
  it("drop cents and shorten big numbers", () => {
    expect(formatMoneyShort(91250)).toBe("$912.50");
    expect(formatMoneyShort(291000)).toBe("$2,910");
    expect(formatMoneyShort(4120049)).toBe("$41,200");
    expect(formatMoneyShort(41250000)).toBe("$412.5K");
    expect(formatMoneyShort(50000000)).toBe("$500K");
    expect(formatMoneyShort(99999000)).toBe("$1M");
    expect(formatMoneyShort(125000000)).toBe("$1.25M");
    expect(formatMoneyShort(-150000)).toBe("-$1,500");
    expect(formatMoneyShort(null)).toBe("—");
  });
});

describe("dates", () => {
  it("uses the store's time zone for today", () => {
    const at = new Date("2026-12-08T05:30:00Z");
    expect(localDate("America/Chicago", at)).toBe("2026-12-07");
    expect(localDate("UTC", at)).toBe("2026-12-08");
  });
  it("accepts only real calendar dates", () => {
    expect(isDateString("2028-02-29")).toBe(true);
    expect(isDateString("2026-02-29")).toBe(false);
    expect(isDateString("2026-2-1")).toBe(false);
    expect(isDateString(20260201)).toBe(false);
  });
  it("adds days across months, years and leap days", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-03-21", "2026-04-20")).toBe(30);
    expect(daysBetween("2026-04-20", "2026-03-21")).toBe(-30);
    // Daylight saving time doesn't shift whole days.
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
  });
  it("formats days for people", () => {
    expect(formatDay("2027-01-07")).toBe("Jan 7, 2027");
  });
});

describe("money", () => {
  it("formats cents as dollars", () => {
    expect(formatMoney(123450)).toBe("$1,234.50");
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(null)).toBe("—");
  });
  it("reads amounts staff type", () => {
    expect(parseCents("24.99")).toBe(2499);
    expect(parseCents("$1,250")).toBe(125000);
    expect(parseCents(" 5 ")).toBe(500);
    expect(parseCents("0.1")).toBe(10);
    expect(parseCents("")).toBeNull();
    expect(parseCents(null)).toBeNull();
  });
  it("rejects amounts that aren't valid", () => {
    expect(parseCents("1.234")).toBeUndefined();
    expect(parseCents("-5")).toBeUndefined();
    expect(parseCents("abc")).toBeUndefined();
    expect(parseCents("2,000,000", 100_000_000)).toBeUndefined();
  });
});
