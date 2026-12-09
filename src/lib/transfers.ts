import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliver } from "@/lib/notify";
import { demoDeliveries, type NoticeAttempt } from "@/lib/notify/outcome";
import { canText } from "@/lib/consent";
import { renderNotice, type NoticeTemplate } from "@/lib/notify/templates";
import { formatSlot } from "@/lib/slots";
import { env } from "@/lib/env";
import type { Store, Transfer } from "@/lib/types";

export const trackingLink = (t: Pick<Transfer, "public_token">) => `${env.siteUrl()}/t/${t.public_token}`;

type NoticeStore = Pick<Store, "notice_name" | "timezone" | "free_storage_days">;

function noticeText(store: NoticeStore, t: Transfer, template: NoticeTemplate): string {
  return renderNotice(template, {
    storeName: store.notice_name,
    number: t.number,
    link: trackingLink(t),
    when: t.pickup_at ? formatSlot(t.pickup_at, store.timezone) : undefined,
    freeDays: store.free_storage_days,
  });
}

const MANUAL: Partial<Record<Transfer["status"], NoticeTemplate>> = { expected: "booked", arrived: "arrived", scheduled: "scheduled" };

/**
 * The update Caliber would send for this order right now, word for word, for staff to send
 * themselves (Copy message). Null once the order is closed.
 */
export function manualNotice(store: NoticeStore, t: Transfer): string | null {
  const template = MANUAL[t.status];
  return template ? noticeText(store, t, template) : null;
}

/**
 * Sends a customer notice and records each attempt in the notices table: sent, failed, or
 * skipped when that channel isn't connected yet or the store is a demo store (which never
 * sends). Texts go only to customers who opted in; email goes whenever one is on file.
 * Returns the attempts (none means the store has to call the customer) and the words;
 * noticeOutcome turns them into the message for staff.
 */
export async function notify(db: SupabaseClient, store: Store, t: Transfer, template: NoticeTemplate): Promise<NoticeAttempt> {
  const body = noticeText(store, t, template);
  const to = { phone: canText(t) ? t.customer_phone : null, email: t.customer_email };
  const results = store.is_demo ? demoDeliveries(to) : await deliver({ ...to, subject: `${store.notice_name}: order #${t.number}`, body });
  if (results.length === 0) return { results, body };
  await db.from("notices").insert(
    results.map((r) => ({
      store_id: store.id, transfer_id: t.id, channel: r.channel, template, body,
      status: r.ok ? "sent" : r.skipped ? "skipped" : "failed", error: r.error ?? null,
    })),
  );
  return { results, body };
}

/** Days since a timestamp, in whole days. */
export function daysSince(iso: string | null, now = Date.now()): number {
  return iso ? Math.floor((now - Date.parse(iso)) / 86_400_000) : 0;
}

/** Needs attention: a shipment 8+ days late, a gun 10+ days on the shelf, or a denied check not yet cancelled. */
export function needsAttention(t: Transfer, now = Date.now()): boolean {
  if (t.status === "expected") return daysSince(t.booked_at, now) >= 8;
  if (t.nics_result === "denied" && (t.status === "arrived" || t.status === "scheduled")) return true;
  if (t.status === "arrived" || t.status === "scheduled") return daysSince(t.arrived_at, now) >= 10;
  return false;
}

/** "Arrived today", "1 day on shelf", "3 days since booked". */
export function ageLabel(t: Transfer, now = Date.now()): string {
  if (t.status === "expected") {
    const d = daysSince(t.booked_at, now);
    return d === 0 ? "Booked today" : `${d} ${d === 1 ? "day" : "days"} since booked`;
  }
  if ((t.status === "arrived" || t.status === "scheduled") && t.arrived_at) {
    const d = daysSince(t.arrived_at, now);
    return d === 0 ? "Arrived today" : `${d} ${d === 1 ? "day" : "days"} on shelf`;
  }
  return "";
}
