import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { demoData } from "@/lib/demo";
import { renderNotice } from "@/lib/notify/templates";
import { formatSlot } from "@/lib/slots";
import { trackingLink } from "@/lib/transfers";
import { ticketLink } from "@/lib/ticket-notices";
import { hasUpdate6, type Store } from "@/lib/types";

/**
 * Fills a demo store with sample data (src/lib/demo.ts) as the signed-in owner, so the
 * store's own security rules apply. The database keeps sample dates only in demo stores
 * (updates 0005 and 0006). Returns what went wrong in plain words, or null.
 */
export async function fillDemoStore(db: SupabaseClient, store: Store, ownerId: string): Promise<string | null> {
  if (!store.is_demo) return "Sample data only goes in a demo store.";
  const plan = demoData({
    now: new Date(), timezone: store.timezone, noticeName: store.notice_name, pickupHours: store.pickup_hours,
    feeCents: store.transfer_fee_cents, ownerId,
  });
  const s = store.id;
  const failed = (what: string, e: { message: string } | null) => `Couldn't add the sample ${what}${e ? `: ${e.message}` : "."}`;

  type Saved = { id: string; number: number; public_token: string; customer_phone: string; pickup_at?: string | null };
  const { data: transfers, error: e1 } = await db.from("transfers")
    .insert(plan.transfers.map((t) => ({ ...t.row, store_id: s })))
    .select("id, number, public_token, customer_phone, pickup_at");
  if (e1 || !transfers) return failed("orders", e1);
  const { data: tickets, error: e2 } = await db.from("work_tickets")
    .insert(plan.tickets.map((t) => ({ ...t.row, store_id: s })))
    .select("id, number, public_token, customer_phone");
  if (e2 || !tickets) return failed("service tickets", e2);

  // Every sample customer has their own phone number, so saved rows are matched by it.
  const transferBy = new Map((transfers as Saved[]).map((r) => [r.customer_phone, r]));
  const ticketBy = new Map((tickets as Saved[]).map((r) => [r.customer_phone, r]));
  const notices = [
    ...plan.transfers.flatMap((t) => {
      const r = transferBy.get(t.row.customer_phone)!;
      return t.notices.map((n) => ({
        store_id: s, transfer_id: r.id, ticket_id: null, channel: n.channel, template: n.template, status: "sent", error: null, sent_at: n.at,
        body: renderNotice(n.template, {
          storeName: store.notice_name, number: r.number, link: trackingLink(r),
          when: r.pickup_at ? formatSlot(r.pickup_at, store.timezone) : undefined, freeDays: store.free_storage_days,
        }),
      }));
    }),
    ...plan.tickets.flatMap((t) => {
      const r = ticketBy.get(t.row.customer_phone)!;
      return t.notices.map((n) => ({
        store_id: s, transfer_id: null, ticket_id: r.id, channel: n.channel, template: n.template, status: "sent", error: null, sent_at: n.at,
        body: renderNotice(n.template, { storeName: store.notice_name, number: r.number, link: ticketLink(r) }),
      }));
    }),
  ];
  const notes = plan.tickets.flatMap((t) => t.notes.map((n) => ({
    store_id: s, ticket_id: ticketBy.get(t.row.customer_phone)!.id, kind: "note", body: n.body, actor: ownerId, at: n.at,
  })));
  const [{ error: e3 }, { error: e4 }] = await Promise.all([
    db.from("notices").insert(notices),
    notes.length ? db.from("ticket_events").insert(notes) : Promise.resolve({ error: null }),
  ]);
  if (e3) return failed("messages", e3);
  if (e4) return failed("work notes", e4);

  const { data: items, error: e5 } = await db.from("inventory_items")
    .insert(plan.items.map((i) => ({ ...i.row, store_id: s })))
    .select("id, sku");
  if (e5 || !items) return failed("stock", e5);
  const itemBy = new Map((items as { id: string; sku: string }[]).map((r) => [r.sku, r.id]));
  // In date order, so stock on hand never dips below zero along the way.
  const moves = plan.items
    .flatMap((i) => i.moves.map((m) => ({ ...m, store_id: s, item_id: itemBy.get(i.row.sku)! })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const { error: e6 } = await db.from("inventory_moves").insert(moves);
  if (e6) return failed("stock history", e6);

  // The bound book, unless the database is older or the owner turned the book off.
  if (!hasUpdate6(store) || !store.book_enabled) return null;
  const lines = plan.book.map(({ transfer, ticket, item, ...line }) => ({
    ...line, store_id: s,
    transfer_id: transfer ? transferBy.get(transfer)!.id : null,
    ticket_id: ticket ? ticketBy.get(ticket)!.id : null,
    item_id: item ? itemBy.get(item)! : null,
    note: ticket ? `Service ticket #${ticketBy.get(ticket)!.number}` : line.note,
  }));
  const { data: written, error: e7 } = await db.from("book_entries").insert(lines).select("id, serial");
  if (e7 || !written) return failed("bound book", e7);
  const misread = plan.correction && (written as { id: string; serial: string }[]).find((l) => l.serial === plan.correction!.serial);
  if (plan.correction && misread) {
    const { error: e8 } = await db.rpc("book_correct", {
      p_entry: misread.id, p_changes: { serial: plan.correction.to }, p_reason: plan.correction.reason,
    });
    if (e8) return failed("bound book correction", e8);
  }
  return null;
}
