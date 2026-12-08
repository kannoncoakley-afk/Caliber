import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliver } from "@/lib/notify";
import { canText } from "@/lib/consent";
import { renderNotice } from "@/lib/notify/templates";
import { env } from "@/lib/env";
import type { Store, WorkTicket } from "@/lib/types";

export const ticketLink = (t: Pick<WorkTicket, "public_token">) => `${env.siteUrl()}/w/${t.public_token}`;

/**
 * Sends a service-order notice by text (only with opt-in) and email, and records each
 * attempt. Like transfer notices, the wording never names the item. Returns how many
 * channels were tried (0 means the store has to call).
 */
export async function notifyTicket(
  db: SupabaseClient, store: Store, t: WorkTicket, template: "ticket_received" | "ticket_ready" | "ticket_reminder",
): Promise<number> {
  const body = renderNotice(template, { storeName: store.notice_name, number: t.number, link: ticketLink(t) });
  const results = await deliver({
    phone: canText(t) ? t.customer_phone : null,
    email: t.customer_email,
    subject: `${store.notice_name}: service order #${t.number}`,
    body,
  });
  if (results.length === 0) return 0;
  await db.from("notices").insert(results.map((r) => ({
    store_id: store.id, ticket_id: t.id, channel: r.channel, template, body,
    status: r.ok ? "sent" : "failed", error: r.error ?? null,
  })));
  return results.length;
}
