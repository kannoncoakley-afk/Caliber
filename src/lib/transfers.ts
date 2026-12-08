import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliver } from "@/lib/notify";
import { canText } from "@/lib/consent";
import { renderNotice, type NoticeTemplate } from "@/lib/notify/templates";
import { formatSlot } from "@/lib/slots";
import { env } from "@/lib/env";
import type { Store, Transfer } from "@/lib/types";

export const trackingLink = (t: Pick<Transfer, "public_token">) => `${env.siteUrl()}/t/${t.public_token}`;

/**
 * Sends a customer notice and records each delivery attempt in the notices table.
 * Texts go only to customers who opted in; email goes whenever one is on file.
 * Returns how many channels were tried (0 means the store has to call the customer).
 */
export async function notify(db: SupabaseClient, store: Store, t: Transfer, template: NoticeTemplate): Promise<number> {
  const body = renderNotice(template, {
    storeName: store.notice_name,
    number: t.number,
    link: trackingLink(t),
    when: t.pickup_at ? formatSlot(t.pickup_at, store.timezone) : undefined,
    freeDays: store.free_storage_days,
  });
  const results = await deliver({
    phone: canText(t) ? t.customer_phone : null,
    email: t.customer_email,
    subject: `${store.notice_name}: order #${t.number}`,
    body,
  });
  if (results.length === 0) return 0;
  await db.from("notices").insert(
    results.map((r) => ({
      store_id: store.id, transfer_id: t.id, channel: r.channel, template, body,
      status: r.ok ? "sent" : "failed", error: r.error ?? null,
    })),
  );
  return results.length;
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
