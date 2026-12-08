import { describe, expect, it } from "vitest";
import { BLOCKED_WORDS, renderNotice, type NoticeTemplate } from "@/lib/notify/templates";

const all: NoticeTemplate[] = ["booked", "arrived", "scheduled", "reminder", "completed", "ticket_received", "ticket_ready", "ticket_reminder"];

describe("notice templates", () => {
  it.each(all)("%s never contains firearm words", (t) => {
    const body = renderNotice(t, { storeName: "Cedar Valley", number: 1041, link: "https://x.example/t/abc", when: "Tue, Dec 8, 11:00 AM", freeDays: 14 });
    for (const w of BLOCKED_WORDS) expect(body.toLowerCase()).not.toMatch(new RegExp(`\\b${w}\\b`));
    expect(body).toContain("1041");
    expect(body.length).toBeLessThan(320);
  });
});
