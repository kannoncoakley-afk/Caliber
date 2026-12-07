import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliver } from "@/lib/notify";
import { renderNotice, type NoticeTemplate } from "@/lib/notify/templates";
import { formatSlot } from "@/lib/slots";
import { env } from "@/lib/env";
import type { Store, Transfer } from "@/lib/types";

export const trackingLink = (t: Pick<Transfer, "public_token">) => `${env.siteUrl()}/t/${t.public_token}`;

/** Sends a customer notice and records each delivery attempt in the notices table. */
export async function notify(db: SupabaseClient, store: Store, t: Transfer, template: NoticeTemplate) {
  const body = renderNotice(template, {
    storeName: store.notice_name,
    number: t.number,
    link: trackingLink(t),
    when: t.pickup_at ? formatSlot(t.pickup_at, store.timezone) : undefined,
    freeDays: store.free_storage_days,
  });
  const results = await deliver({
    phone: t.customer_phone,
    email: t.customer_email,
    subject: `${store.notice_name}: order #${t.number}`,
    body,
  });
  await db.from("notices").insert(
    results.map((r) => ({
      store_id: store.id, transfer_id: t.id, channel: r.channel, template, body,
      status: r.ok ? "sent" : "failed", error: r.error ?? null,
    })),
  );
}

/** Days since a timestamp, in whole days. */
export function daysSince(iso: string | null, now = Date.now()): number {
  return iso ? Math.floor((now - Date.parse(iso)) / 86_400_000) : 0;
}

/** Needs attention: a shipment 8+ days late, or a gun 10+ days on the shelf. */
export function needsAttention(t: Transfer, now = Date.now()): boolean {
  if (t.status === "expected") return daysSince(t.booked_at, now) >= 8;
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
