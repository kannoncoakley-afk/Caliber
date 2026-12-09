import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "@/lib/supabase/paged";
import { addDays, formatDay, localDate } from "@/lib/dates";
import {
  bookTodos, isHandgunType, multipleHandgunSales, openWeekdays,
  type BookTodo, type DispositionFields, type MultipleSale, type TodoInput,
} from "@/lib/book";
import type { BookEntry, Store } from "@/lib/types";

/** How far back closed orders, tickets and sold firearms are checked for missing lines. */
const LOOKBACK_DAYS = 60;

/** What the store's book still needs: firearms not logged yet and lines whose firearm has gone. */
export async function loadBookTodos(db: SupabaseClient, store: Store): Promise<BookTodo[]> {
  if (!store.book_enabled) return [];
  const s = store.id;
  const today = localDate(store.timezone);
  const lookback = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString();
  const since = store.book_started_at && store.book_started_at > lookback ? store.book_started_at : lookback;
  const todoEntry = "id, number, serial, manufacturer, model, transfer_id, ticket_id, item_id, disposed_on";

  const [onHandTransfers, closedTransfers, openTickets, closedTickets, stock, sold, onHand] = await Promise.all([
    allRows<TodoInput["transfers"][number]>((a, b) => db.from("transfers")
      .select("id, number, status, customer_name, item_description, arrived_at, completed_at")
      .eq("store_id", s).in("status", ["arrived", "scheduled"]).order("id").range(a, b)),
    allRows<TodoInput["transfers"][number]>((a, b) => db.from("transfers")
      .select("id, number, status, customer_name, item_description, arrived_at, completed_at")
      .eq("store_id", s).in("status", ["done", "cancelled"]).gte("updated_at", since).order("id").range(a, b)),
    allRows<TodoInput["tickets"][number]>((a, b) => db.from("work_tickets")
      .select("id, number, status, customer_name, item_description, is_firearm, received_at, closed_at")
      .eq("store_id", s).eq("is_firearm", true).in("status", ["open", "in_progress", "waiting_parts", "ready"]).order("id").range(a, b)),
    allRows<TodoInput["tickets"][number]>((a, b) => db.from("work_tickets")
      .select("id, number, status, customer_name, item_description, is_firearm, received_at, closed_at")
      .eq("store_id", s).eq("is_firearm", true).gte("closed_at", since).order("id").range(a, b)),
    allRows<TodoInput["items"][number]>((a, b) => db.from("inventory_items")
      .select("id, name, serial, kind, quantity, received_on, archived, updated_at")
      .eq("store_id", s).eq("kind", "firearm").eq("archived", false).gt("quantity", 0).order("id").range(a, b)),
    allRows<TodoInput["items"][number]>((a, b) => db.from("inventory_items")
      .select("id, name, serial, kind, quantity, received_on, archived, updated_at")
      .eq("store_id", s).eq("kind", "firearm").eq("quantity", 0).gte("updated_at", since).order("id").range(a, b)),
    allRows<TodoInput["entries"][number]>((a, b) => db.from("book_entries").select(todoEntry)
      .eq("store_id", s).is("disposed_on", null).order("id").range(a, b)),
  ]);
  const transfers = [...onHandTransfers, ...closedTransfers];
  const tickets = [...openTickets, ...closedTickets];
  // Every line tied to these orders and tickets, however long ago it was closed: an order
  // picked up months back but edited today still has its line.
  const [forTransfers, forTickets] = await Promise.all([
    linesFor(db, s, "transfer_id", transfers.map((t) => t.id), todoEntry),
    linesFor(db, s, "ticket_id", tickets.map((t) => t.id), todoEntry),
  ]);
  const entries = new Map([...onHand, ...forTransfers, ...forTickets].map((e) => [e.id, e]));

  return bookTodos({
    storeId: s, today, tz: store.timezone, open: openWeekdays(store.pickup_hours),
    startedOn: store.book_started_at ? localDate(store.timezone, new Date(store.book_started_at)) : null,
    transfers, tickets, items: [...stock, ...sold], entries: [...entries.values()],
  });
}

/** Possible multiple handgun sales (Form 3310.4) in the last two weeks. */
export async function loadMultipleSales(db: SupabaseClient, store: Store, days = 14): Promise<MultipleSale[]> {
  const today = localDate(store.timezone);
  const { data } = await db.from("book_entries")
    .select("id, number, manufacturer, model, serial, type, disposed_on, disposed_kind, disposed_to_name")
    .eq("store_id", store.id).eq("disposed_kind", "sale").gte("disposed_on", addDays(today, -(days + 10)))
    .order("disposed_on").limit(2000);
  return multipleHandgunSales((data ?? []) as Parameters<typeof multipleHandgunSales>[0], openWeekdays(store.pickup_hours))
    .filter((g) => g.due >= addDays(today, -days));
}

/** Staff emails by user id, for "written by". */
export async function teamEmails(db: SupabaseClient, storeId: string): Promise<Map<string, string>> {
  const { data } = await db.rpc("store_team", { p_store: storeId });
  return new Map(((data ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));
}

/** The book's lines tied to these orders, tickets or items (in batches, so long lists still fit in a request). */
export async function linesFor(
  db: SupabaseClient, storeId: string, key: "transfer_id" | "ticket_id" | "item_id", ids: string[], columns = "*",
): Promise<BookEntry[]> {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 100) batches.push(unique.slice(i, i + 100));
  const found = await Promise.all(batches.map(async (batch) => {
    const { data } = await db.from("book_entries").select(columns).eq("store_id", storeId).in(key, batch).order("number").limit(1000);
    return (data ?? []) as unknown as BookEntry[];
  }));
  return found.flat().sort((a, b) => a.number - b.number);
}

/** Every line of the book, in order (for printing and downloads). */
export function allBookLines(db: SupabaseClient, storeId: string): Promise<BookEntry[]> {
  return allRows<BookEntry>((a, b) => db.from("book_entries").select("*").eq("store_id", storeId).order("number").range(a, b), 500);
}

/** Database messages in plain words. The book's own rules already explain themselves. */
export function friendlyBookError(message: string | undefined, code?: string): string {
  if (code === "23505") return "That firearm is already on hand in your book (same maker and serial number). Find its line, or check the serial.";
  if (code === "23503") return "That order, ticket or item wasn't found in this store.";
  if (code === "23502") return "A required field is blank: manufacturer, model, serial, type, caliber, date received and who it came from all need a value.";
  if (code === "22007" || code === "22008") return "Check the dates.";
  if (message?.includes("turn on the bound book")) return "Turn on the bound book in Settings first.";
  if (message && code === "P0001") return message.charAt(0).toUpperCase() + message.slice(1) + (message.endsWith(".") ? "" : ".");
  return "Could not save. Check each field.";
}

/** Records where a line's firearm went, then checks for a multiple handgun sale. */
export async function recordDisposition(
  db: SupabaseClient, store: Store, e: BookEntry, d: DispositionFields,
): Promise<{ error: string } | { msg: string }> {
  const { error } = await db.rpc("book_dispose", {
    p_entry: e.id, p_on: d.on, p_kind: d.kind, p_name: d.name, p_address: d.address, p_license: d.license, p_4473: d.form4473,
  });
  if (error) return { error: friendlyBookError(error.message, error.code) };
  const what = d.kind === "sale" ? `sold to ${d.name}` : d.kind === "licensee" ? `transferred to ${d.name}`
    : d.kind === "return" ? `returned to ${d.name}` : d.kind === "lost_stolen" ? "recorded as lost or stolen" : `went to ${d.name}`;
  let msg = `Line ${e.number} (${e.manufacturer} ${e.model}, serial ${e.serial}) ${what} on ${formatDay(d.on)}.`;
  if (d.kind === "lost_stolen") msg += " If you haven't yet, report it to ATF (Form 3310.11) and your local police within 48 hours of finding out.";
  if (d.kind === "sale" && isHandgunType(e.type)) {
    const { data: sales } = await db.from("book_entries")
      .select("id, number, manufacturer, model, serial, type, disposed_on, disposed_kind, disposed_to_name")
      .eq("store_id", store.id).eq("disposed_kind", "sale").gte("disposed_on", addDays(d.on, -10)).lte("disposed_on", addDays(d.on, 10))
      .limit(2000);
    const group = multipleHandgunSales((sales ?? []) as Parameters<typeof multipleHandgunSales>[0], openWeekdays(store.pickup_hours))
      .find((g) => g.lines.some((l) => l.id === e.id));
    if (group) {
      msg += ` Possible multiple handgun sale: ${group.person} received ${group.lines.length} handguns (lines ${group.lines.map((l) => l.number).join(", ")}) within five business days. If it's the same person, send ATF Form 3310.4 to ATF and your local police or sheriff by the close of business on ${formatDay(group.due)}.`;
    }
  }
  return { msg };
}
