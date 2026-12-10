import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rankRows, sectionFilters, type Query, type Section, type SectionResult } from "@/lib/search";
import type { BookEntry, InventoryItem, Transfer, WorkTicket } from "@/lib/types";

export type TransferHit = Pick<Transfer, "id" | "number" | "customer_name" | "customer_phone" | "customer_email" | "item_description"
  | "tracking" | "source" | "status" | "booked_at" | "pickup_at" | "completed_at">;
export type TicketHit = Pick<WorkTicket, "id" | "number" | "status" | "category" | "customer_name" | "customer_phone" | "item_description"
  | "serial" | "received_at" | "promised_on">;
export type ItemHit = Pick<InventoryItem, "id" | "kind" | "name" | "brand" | "model" | "sku" | "upc" | "serial" | "caliber" | "condition"
  | "location" | "price_cents" | "quantity" | "archived">;
export type LineHit = Pick<BookEntry, "id" | "number" | "manufacturer" | "importer" | "model" | "serial" | "type" | "caliber"
  | "acquired_on" | "acquired_from_name" | "disposed_on" | "disposed_kind" | "disposed_to_name">;

export type Hits = {
  transfers: SectionResult<TransferHit>;
  tickets: SectionResult<TicketHit>;
  inventory: SectionResult<ItemHit>;
  book: SectionResult<LineHit>;
};

const TABLE: Record<Section, string> = { transfers: "transfers", tickets: "work_tickets", inventory: "inventory_items", book: "book_entries" };
// Only what a result shows. Costs stay out.
const COLUMNS: Record<Section, string> = {
  transfers: "id, number, customer_name, customer_phone, customer_email, item_description, tracking, source, status, booked_at, pickup_at, completed_at",
  tickets: "id, number, status, category, customer_name, customer_phone, item_description, serial, received_at, promised_on",
  inventory: "id, kind, name, brand, model, sku, upc, serial, caliber, condition, location, price_cents, quantity, archived",
  book: "id, number, manufacturer, importer, model, serial, type, caliber, acquired_on, acquired_from_name, disposed_on, disposed_kind, disposed_to_name",
};
// Newest first; items on hand before archived ones.
const ORDER: Record<Section, [string, boolean][]> = {
  transfers: [["booked_at", false], ["id", true]],
  tickets: [["received_at", false], ["id", true]],
  inventory: [["archived", true], ["name", true], ["id", true]],
  book: [["number", false]],
};
const NUMBERED: Section[] = ["transfers", "tickets", "book"];

/** One section's matches, rows `from` to `to` (counting from 0), with how many match in all. */
export async function searchSection(db: SupabaseClient, storeId: string, section: Section, q: Query, from: number, to: number): Promise<SectionResult<{ id: string; number?: number }>> {
  const filters = sectionFilters(section, q);
  if (!filters) return { section, rows: [], count: 0 };
  let query = db.from(TABLE[section]).select(COLUMNS[section], { count: "exact" }).eq("store_id", storeId);
  for (const f of filters) query = query.or(f);
  for (const [col, ascending] of ORDER[section]) query = query.order(col, { ascending });
  const { data, count, error } = await query.range(from, to);
  if (error) return { section, rows: [], count: 0, error: true };
  const rows = (data ?? []) as unknown as { id: string; number?: number }[];
  return { section, rows, count: count ?? rows.length };
}

/**
 * The first `per` matches in each section, exact matches first. A record whose number was
 * searched for is always shown, even when newer records match the same digits.
 */
export async function searchAll(db: SupabaseClient, storeId: string, q: Query, sections: Section[], per: number): Promise<Hits> {
  const results = await Promise.all(sections.map(async (section) => {
    const r = await searchSection(db, storeId, section, q, 0, per - 1);
    if (!r.error && q.number !== null && NUMBERED.includes(section) && r.count > r.rows.length && !r.rows.some((x) => x.number === q.number)) {
      const { data } = await db.from(TABLE[section]).select(COLUMNS[section]).eq("store_id", storeId).eq("number", q.number).maybeSingle();
      if (data) r.rows = [data as unknown as { id: string; number?: number }, ...r.rows];
    }
    return { ...r, rows: rankRows(r.rows, q) };
  }));
  const empty = (section: Section) => ({ section, rows: [], count: 0 });
  const of = (s: Section) => results.find((r) => r.section === s) ?? empty(s);
  return {
    transfers: of("transfers") as Hits["transfers"],
    tickets: of("tickets") as Hits["tickets"],
    inventory: of("inventory") as Hits["inventory"],
    book: of("book") as Hits["book"],
  };
}
