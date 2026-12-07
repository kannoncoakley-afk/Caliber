import { describe, expect, it } from "vitest";
import { canText, optIn, optOut, smsConsentText, smsDisclosure, staffConsentText } from "@/lib/consent";

describe("text consent", () => {
  it("texts only customers who opted in and have not opted out", () => {
    expect(canText({ sms_consent: false, sms_opted_out_at: null })).toBe(false);
    expect(canText({ sms_consent: true, sms_opted_out_at: null })).toBe(true);
    expect(canText({ sms_consent: true, sms_opted_out_at: "2026-12-07T00:00:00Z" })).toBe(false);
  });

  it("opting in again clears an earlier opt-out", () => {
    const now = new Date("2026-12-07T15:00:00Z");
    const fields = optIn("tracking_page", smsConsentText("Cedar Valley", "tracking"), now);
    expect(fields).toMatchObject({
      sms_consent: true, sms_opted_out_at: null, sms_consent_source: "tracking_page", sms_consent_at: now.toISOString(),
    });
    expect(canText(fields)).toBe(true);
    expect(canText({ ...fields, ...optOut(now) })).toBe(false);
  });

  it("includes what carriers check for, and says texts are not required to book", () => {
    const text = smsConsentText("Cedar Valley");
    for (const part of ["Cedar Valley", "Message frequency varies", "Msg & data rates may apply", "HELP", "STOP", "not required to book"]) {
      expect(text).toContain(part);
    }
    expect(smsConsentText("Cedar Valley", "tracking")).not.toContain("not required to book");
    expect(staffConsentText("Cedar Valley")).toContain("STOP");
  });

  it("saves exactly the words the customer saw", () => {
    const d = smsDisclosure("Cedar Valley");
    expect(smsConsentText("Cedar Valley")).toBe(`${d.label} ${d.details}`);
  });
});
