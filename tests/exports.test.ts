import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { TICKET_EXPORT_COLUMNS, ticketExportRow } from "@/lib/tickets";
import type { WorkTicket } from "@/lib/types";

const ticket = (p: Partial<WorkTicket> = {}): WorkTicket => ({
  id: "t1", store_id: "s1", number: 7, public_token: "secret-link-token", status: "ready", category: "gunsmithing",
  customer_name: "Pat Doe", customer_phone: "+15155550100", customer_email: null, item_description: "Bolt rifle",
  serial: "AB123", is_firearm: true, work_requested: "Mount scope", work_done: "Mounted and bore-sighted",
  assigned_to: "u1", promised_on: "2026-12-10", estimate_cents: 4500, final_cents: 5000, paid: false,
  logged_in_book: true, returned_to_owner_checked: false, received_at: "2026-12-01T15:00:00Z",
  ready_at: "2026-12-05T18:00:00Z", closed_at: null, updated_at: "2026-12-05T18:00:00Z", sms_consent: true,
  sms_consent_at: "2026-12-01T15:00:00Z", sms_consent_source: "staff", sms_consent_text: "consent text",
  sms_opted_out_at: null, ...p,
});

describe("service ticket export", () => {
  it("leaves out the customer's private status-page link", () => {
    expect(TICKET_EXPORT_COLUMNS).not.toContain("public_token");
    const csv = toCsv([...TICKET_EXPORT_COLUMNS], [ticketExportRow(ticket(), () => undefined)]);
    expect(csv).not.toContain("secret-link-token");
  });

  it("names the assigned staff member by email, and keeps an unknown id as is", () => {
    const col = TICKET_EXPORT_COLUMNS.indexOf("assigned_to");
    expect(ticketExportRow(ticket(), (id) => (id === "u1" ? "tech@example.com" : undefined))[col]).toBe("tech@example.com");
    expect(ticketExportRow(ticket({ assigned_to: "u9" }), () => undefined)[col]).toBe("u9");
    expect(ticketExportRow(ticket({ assigned_to: null }), () => "x@example.com")[col]).toBeNull();
  });

  it("writes one value per column, in column order", () => {
    const row = ticketExportRow(ticket(), () => undefined);
    expect(row).toHaveLength(TICKET_EXPORT_COLUMNS.length);
    expect(row[TICKET_EXPORT_COLUMNS.indexOf("number")]).toBe(7);
    expect(row[TICKET_EXPORT_COLUMNS.indexOf("serial")]).toBe("AB123");
  });

  it("neutralizes spreadsheet formulas typed into ticket text", () => {
    const csv = toCsv([...TICKET_EXPORT_COLUMNS], [ticketExportRow(ticket({ work_requested: "=HYPERLINK(\"x\")" }), () => undefined)]);
    expect(csv).toContain("\"'=HYPERLINK(\"\"x\"\")\"");
  });
});
