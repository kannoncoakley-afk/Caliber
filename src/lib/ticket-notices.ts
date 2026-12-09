import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliver } from "@/lib/notify";
import { demoDeliveries, type NoticeAttempt } from "@/lib/notify/outcome";
import { canText } from "@/lib/consent";
import { renderNotice } from "@/lib/notify/templates";
import { env } from "@/lib/env";
import type { Store, WorkTicket } from "@/lib/types";

export const ticketLink = (t: Pick<WorkTicket, "public_token">) => `${env.siteUrl()}/w/${t.public_token}`;

type TicketTemplate = "ticket_received" | "ticket_ready" | "ticket_reminder";

const ticketNoticeText = (store: Pick<Store, "notice_name">, t: WorkTicket, template: TicketTemplate) =>
  renderNotice(template, { storeName: store.notice_name, number: t.number, link: ticketLink(t) });

/**
 * The update Caliber would send for this service order right now, word for word, for staff
 * to send themselves (Copy message). Null once the ticket is closed.
 */
export function manualTicketNotice(store: Pick<Store, "notice_name">, t: WorkTicket): string | null {
  if (t.status === "ready") return ticketNoticeText(store, t, "ticket_ready");
  if (t.status === "open" || t.status === "in_progress" || t.status === "waiting_parts") return ticketNoticeText(store, t, "ticket_received");
  return null;
}

/**
 * Sends a service-order notice by text (only with opt-in) and email, and records each
 * attempt: sent, failed, or skipped when that channel isn't connected yet or the store is
 * a demo store. Like transfer notices, the wording never names the item. Returns the
 * attempts (none means the store has to call) and the words.
 */
export async function notifyTicket(db: SupabaseClient, store: Store, t: WorkTicket, template: TicketTemplate): Promise<NoticeAttempt> {
  const body = ticketNoticeText(store, t, template);
  const to = { phone: canText(t) ? t.customer_phone : null, email: t.customer_email };
  const results = store.is_demo ? demoDeliveries(to) : await deliver({ ...to, subject: `${store.notice_name}: service order #${t.number}`, body });
  if (results.length === 0) return { results, body };
  await db.from("notices").insert(results.map((r) => ({
    store_id: store.id, ticket_id: t.id, channel: r.channel, template, body,
    status: r.ok ? "sent" : r.skipped ? "skipped" : "failed", error: r.error ?? null,
  })));
  return { results, body };
}
