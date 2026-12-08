/**
 * Work tickets: repairs, gunsmithing, cleaning and installs. Status rules match the
 * database (supabase/migrations/0004): closed tickets never reopen, and a firearm goes
 * back only to the person who left it, after an ID check.
 */
import { localDate } from "@/lib/dates";
import type { TicketCategory, TicketStatus, WorkTicket } from "@/lib/types";

/**
 * Columns of the service-ticket CSV export. The customer's private status-page link
 * (public_token) is left out: anyone holding it could open that page.
 */
export const TICKET_EXPORT_COLUMNS = [
  "number", "status", "category", "customer_name", "customer_phone", "customer_email", "item_description",
  "serial", "is_firearm", "work_requested", "work_done", "assigned_to", "promised_on", "estimate_cents",
  "final_cents", "paid", "logged_in_book", "returned_to_owner_checked", "received_at", "ready_at", "closed_at",
  "sms_consent", "sms_consent_at", "sms_consent_source", "sms_opted_out_at",
] as const satisfies readonly (keyof WorkTicket)[];

/** One CSV row for a ticket. `who` turns a staff user id into an email; unknown ids stay as ids. */
export function ticketExportRow(t: WorkTicket, who: (userId: string) => string | undefined): unknown[] {
  return TICKET_EXPORT_COLUMNS.map((c) => (c === "assigned_to" ? (t.assigned_to ? who(t.assigned_to) ?? t.assigned_to : null) : t[c]));
}

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Checked in",
  in_progress: "In progress",
  waiting_parts: "Waiting on parts",
  ready: "Ready for pickup",
  picked_up: "Picked up",
  cancelled: "Cancelled",
};

export const TICKET_CATEGORY_LABEL: Record<TicketCategory, string> = {
  repair: "Repair",
  gunsmithing: "Gunsmithing",
  cleaning: "Cleaning",
  install: "Install or mount",
  custom: "Custom work",
  other: "Other",
};

export const TICKET_CATEGORIES = Object.keys(TICKET_CATEGORY_LABEL) as TicketCategory[];
export const OPEN_STATUSES: TicketStatus[] = ["open", "in_progress", "waiting_parts"];

export const isClosed = (s: TicketStatus) => s === "picked_up" || s === "cancelled";

/** Status changes offered as buttons. Picking up and cancelling have their own forms. */
export function nextStatuses(s: TicketStatus): TicketStatus[] {
  switch (s) {
    case "open": return ["in_progress", "waiting_parts", "ready"];
    case "in_progress": return ["waiting_parts", "ready"];
    case "waiting_parts": return ["in_progress", "ready"];
    case "ready": return ["in_progress"];
    default: return [];
  }
}

/** Past its promised date and still not ready. Dates are YYYY-MM-DD. */
export function isOverdue(t: Pick<WorkTicket, "status" | "promised_on">, today: string): boolean {
  return !!t.promised_on && OPEN_STATUSES.includes(t.status) && t.promised_on < today;
}

/** Whole days a finished job has waited for the customer. */
export function daysWaiting(t: Pick<WorkTicket, "status" | "ready_at">, now = Date.now()): number {
  return t.status === "ready" && t.ready_at ? Math.max(0, Math.floor((now - Date.parse(t.ready_at)) / 86_400_000)) : 0;
}

/**
 * A firearm left with the store overnight must be entered in the A&D bound book
 * (27 CFR 478.125). Returns a reminder until staff mark it logged.
 */
export function bookReminder(
  t: Pick<WorkTicket, "is_firearm" | "logged_in_book" | "status" | "received_at">, today: string, tz: string,
): { tone: "info" | "alert"; text: string } | null {
  if (!t.is_firearm || t.logged_in_book || isClosed(t.status)) return null;
  return localDate(tz, new Date(t.received_at)) < today
    ? { tone: "alert", text: "Held overnight: this firearm must be in your A&D bound book. Log it there, then check the box." }
    : { tone: "info", text: "If this firearm stays overnight, log it in your A&D bound book." };
}

export const RETURN_RULE =
  "A firearm left for service goes back only to the person who left it, after you check their photo ID. " +
  "Anyone else needs a Form 4473 and a background check, like a sale.";
