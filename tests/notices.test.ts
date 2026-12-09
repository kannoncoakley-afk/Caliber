import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DEMO_NOT_SENT, connectionNote, demoDeliveries, noticeOutcome, noticeStatusLabel, type Delivery } from "@/lib/notify/outcome";
import { deliver, smsIsConnected } from "@/lib/notify";
import { manualNotice } from "@/lib/transfers";
import { manualTicketNotice } from "@/lib/ticket-notices";
import { textMessageHref } from "@/lib/links";
import type { Transfer, WorkTicket } from "@/lib/types";

const NAMES = ["NOTIFY_SMS_PROVIDER", "NOTIFY_EMAIL_PROVIDER", "VERCEL_PROJECT_PRODUCTION_URL", "NEXT_PUBLIC_SITE_URL"] as const;
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
function setEnv(values: Partial<Record<(typeof NAMES)[number], string>>) {
  for (const n of NAMES) {
    if (values[n] === undefined) delete process.env[n];
    else process.env[n] = values[n];
  }
}
afterEach(() => { setEnv(saved as Record<string, string>); vi.restoreAllMocks(); });

const sent = (channel: Delivery["channel"]): Delivery => ({ channel, ok: true });
const failed = (channel: Delivery["channel"]): Delivery => ({ channel, ok: false, error: "500" });
const off = (channel: Delivery["channel"]): Delivery => ({ channel, ok: false, skipped: true });
const BODY = "Demo Store: Your order #1042 is ready for pickup.";
const outcome = (name: string, results: Delivery[]) => noticeOutcome(name, { results, body: BODY });

describe("what staff are told after a notice", () => {
  it("says how the customer was reached", () => {
    expect(outcome("Dana Ruiz", [sent("sms")])).toBe("Dana Ruiz was notified by text.");
    expect(outcome("Dana Ruiz", [sent("sms"), sent("email")])).toBe("Dana Ruiz was notified by text and email.");
    expect(outcome("Dana Ruiz", [failed("sms"), sent("email")])).toBe("Dana Ruiz was notified by email. The text didn't go through.");
    expect(outcome("Dana Ruiz", [off("sms"), sent("email")])).toBe("Dana Ruiz was notified by email.");
  });

  it("never claims a customer was notified when nothing went out", () => {
    const cases: Delivery[][] = [[off("sms")], [off("email")], [off("sms"), off("email")], [failed("email")], [off("sms"), failed("email")], []];
    for (const c of cases) expect(outcome("Dana Ruiz", c)).not.toMatch(/was notified/);
    expect(outcome("Dana Ruiz", [off("sms"), off("email")]))
      .toBe("Texts and email aren't connected yet, so Dana Ruiz wasn't notified. Use Copy message on their order to send it yourself, or call them.");
    expect(outcome("Dana Ruiz", [off("sms"), failed("email")]))
      .toBe("Texts aren't connected yet and the email didn't go through, so Dana Ruiz wasn't notified. Use Copy message on their order to send it yourself, or call them.");
    expect(outcome("Dana Ruiz", [])).toBe("Dana Ruiz has no text opt-in or email, so give them a call.");
  });

  it("in a demo store, sends nothing and shows what the customer would get", () => {
    const results = demoDeliveries({ phone: "+15155550123", email: "dana@example.com" });
    expect(results.map((r) => [r.channel, r.ok, r.skipped, r.error])).toEqual([["sms", false, true, DEMO_NOT_SENT], ["email", false, true, DEMO_NOT_SENT]]);
    expect(outcome("Dana Ruiz", results)).toBe(`Demo store, so nothing was sent. Dana Ruiz would get this by text and email: “${BODY}”`);
    expect(demoDeliveries({ phone: null, email: null })).toEqual([]);
    expect(outcome("Dana Ruiz", demoDeliveries({ phone: null, email: null }))).toMatch(/give them a call/);
    expect(noticeStatusLabel({ channel: "sms", status: "skipped", error: DEMO_NOT_SENT })).toBe("not sent: demo store");
  });

  it("labels each recorded message truthfully", () => {
    expect(noticeStatusLabel({ channel: "sms", status: "sent" })).toBe("");
    expect(noticeStatusLabel({ channel: "sms", status: "skipped" })).toBe("not sent: texts aren't connected yet");
    expect(noticeStatusLabel({ channel: "email", status: "skipped" })).toBe("not sent: email isn't connected yet");
    expect(noticeStatusLabel({ channel: "email", status: "failed" })).toBe("not delivered");
  });

  it("explains on the desk which automatic messages are off", () => {
    expect(connectionNote(true, true)).toBeNull();
    expect(connectionNote(false, false)).toMatch(/texts and emails .* aren't turned on yet/);
    expect(connectionNote(false, true)).toMatch(/^Automatic texts aren't turned on yet/);
    expect(connectionNote(true, false)).toMatch(/^Automatic emails aren't turned on yet/);
  });
});

describe("sending while a service isn't connected", () => {
  it("records texts and email as skipped, not sent", async () => {
    setEnv({});
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(smsIsConnected()).toBe(false);
    const results = await deliver({ phone: "+15155550123", email: "dana@example.com", subject: "s", body: "b" });
    expect(results).toEqual([
      { channel: "sms", ok: false, skipped: true, error: "Texts aren't connected yet" },
      { channel: "email", ok: false, skipped: true, error: "Email isn't connected yet" },
    ]);
  });

  it("knows when texting is connected", () => {
    setEnv({ NOTIFY_SMS_PROVIDER: "webhook" });
    expect(smsIsConnected()).toBe(true);
  });
});

describe("the update staff can send themselves", () => {
  const store = { notice_name: "Cedar Valley Outfitters", timezone: "America/Chicago", free_storage_days: 14 };
  const transfer = (p: Partial<Transfer>) => ({ number: 1042, public_token: "a".repeat(32), pickup_at: null, ...p }) as Transfer;
  const ticket = (p: Partial<WorkTicket>) => ({ number: 207, public_token: "b".repeat(32), ...p }) as WorkTicket;

  it("matches what Caliber would send for the order's current step", () => {
    setEnv({ VERCEL_PROJECT_PRODUCTION_URL: "caliber-x.vercel.app" });
    expect(manualNotice(store, transfer({ status: "expected" })))
      .toBe(`Cedar Valley Outfitters: We got your order #1042. Send the seller our shipping details: https://caliber-x.vercel.app/t/${"a".repeat(32)}. We'll message you when it arrives.`);
    expect(manualNotice(store, transfer({ status: "arrived" }))).toMatch(/order #1042 is ready for pickup\. Pick a time: https:\/\/caliber-x\.vercel\.app\/t\//);
    expect(manualNotice(store, transfer({ status: "scheduled", pickup_at: "2026-12-10T17:00:00Z" }))).toMatch(/Pickup for order #1042 is set for .*11:00/);
    expect(manualNotice(store, transfer({ status: "done" }))).toBeNull();
    expect(manualNotice(store, transfer({ status: "cancelled" }))).toBeNull();
  });

  it("covers service tickets too", () => {
    setEnv({ VERCEL_PROJECT_PRODUCTION_URL: "caliber-x.vercel.app" });
    expect(manualTicketNotice(store, ticket({ status: "in_progress" }))).toMatch(/We have your service order #207/);
    expect(manualTicketNotice(store, ticket({ status: "ready" }))).toMatch(/service order #207 is ready for pickup/);
    expect(manualTicketNotice(store, ticket({ status: "picked_up" }))).toBeNull();
  });

  it("opens the phone's texting app with the update filled in", () => {
    expect(textMessageHref("+15155550123", "Cedar Valley: Your order #1042 is ready. Pick a time: https://x.example/t/abc & more"))
      .toBe("sms:+15155550123?&body=Cedar%20Valley%3A%20Your%20order%20%231042%20is%20ready.%20Pick%20a%20time%3A%20https%3A%2F%2Fx.example%2Ft%2Fabc%20%26%20more");
  });
});
