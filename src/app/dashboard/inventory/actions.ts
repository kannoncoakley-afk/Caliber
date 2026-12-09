"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { staffContext } from "@/lib/staff";
import { parseCents } from "@/lib/money";
import { isDateString, localDate } from "@/lib/dates";
import { ITEM_KINDS, ADJUST_REASONS, signedDelta } from "@/lib/inventory";
import { hasUpdate4, hasUpdate6, type BookEntry, type DisposedKind, type InventoryItem, type ItemKind, type MoveReason, type Store } from "@/lib/types";
import { linesFor } from "@/lib/book-data";
import type { SupabaseClient } from "@supabase/supabase-js";

const bookOn = (store: Store) => hasUpdate6(store) && !!store.book_enabled;

/** The book line on hand for an inventory firearm: tied to the item, or else the only one with its serial. */
async function openLineFor(db: SupabaseClient, store: Store, item: Pick<InventoryItem, "id" | "serial">): Promise<BookEntry | null> {
  const linked = (await linesFor(db, store.id, "item_id", [item.id])).find((l) => !l.disposed_on);
  if (linked || !item.serial) return linked ?? null;
  const { data } = await db.from("book_entries").select("*").eq("store_id", store.id).is("disposed_on", null)
    .is("item_id", null).ilike("serial", item.serial.replace(/[\\%_]/g, "\\$&")).limit(2);
  return data?.length === 1 ? (data[0] as BookEntry) : null;
}

/** A firearm leaving stock for one of these reasons is a disposition of this kind in the book. */
const BOOK_KIND: Partial<Record<MoveReason, DisposedKind>> = {
  sold: "sale", transferred_out: "licensee", lost_stolen: "lost_stolen", damaged: "other", other: "other",
};

const go = (path: string, msg: string, key: "msg" | "error" = "msg"): never => {
  revalidatePath("/dashboard", "layout");
  const [base, hash] = path.split("#"); // the message goes in the query, before any #section
  redirect(`${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}${hash ? `#${hash}` : ""}`);
};

const opt = (form: FormData, name: string, max: number) => {
  const v = String(form.get(name) ?? "").trim();
  return v ? v.slice(0, max) : null;
};
const whole = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : /^\d{1,6}$/.test(s) ? Number(s) : NaN;
};

type ItemFields = Omit<InventoryItem, "id" | "store_id" | "quantity" | "archived" | "created_at" | "updated_at">;

/** Reads and checks the item form. Returns the fields or the first problem. */
function readItem(form: FormData, today: string): { data: ItemFields } | { error: string } {
  const kind = String(form.get("kind") ?? "") as ItemKind;
  if (!ITEM_KINDS.includes(kind)) return { error: "Pick what kind of item this is." };
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 160) return { error: "Give the item a name (2 to 160 characters)." };
  const upc = (opt(form, "upc", 20) ?? "").replace(/\s/g, "") || null;
  if (upc && !/^\d{6,14}$/.test(upc)) return { error: "A UPC is 6 to 14 digits. Scan it or leave it blank." };
  const serial = opt(form, "serial", 60);
  if (kind === "firearm" && !serial) return { error: "A firearm needs its serial number." };
  const cost = parseCents(form.get("cost"));
  const price = parseCents(form.get("price"));
  if (cost === undefined || price === undefined) return { error: "Check the cost and price: numbers like 24.99." };
  const reorder = whole(form.get("reorder_point"));
  if (Number.isNaN(reorder)) return { error: "The reorder point is a whole number, or blank." };
  const received = String(form.get("received_on") ?? "").trim() || today;
  if (!isDateString(received) || received > today) return { error: "Check the date received. It can't be in the future." };
  const condition = form.get("condition") === "used" ? "used" : "new";
  return {
    data: {
      kind, name, condition, upc, serial,
      brand: opt(form, "brand", 80), model: opt(form, "model", 80), caliber: opt(form, "caliber", 40),
      sku: opt(form, "sku", 40), location: opt(form, "location", 60),
      cost_cents: cost, price_cents: price, reorder_point: reorder, received_on: received,
      notes: opt(form, "notes", 2000),
    },
  };
}

const friendly = (message: string | undefined, code?: string) =>
  code === "23505" ? "That SKU is already used by another item."
  : message?.includes("inventory_firearm_serial") ? "A firearm needs a serial number and a quantity of 0 or 1."
  : "Could not save. Check each field.";

export async function createItem(storeId: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  if (!hasUpdate4(store)) go(`/dashboard/inventory?store=${store.id}`, "Run database update 0004 first.", "error");
  const back = `/dashboard/inventory/new?store=${store.id}`;
  const r = readItem(form, localDate(store.timezone));
  if ("error" in r) go(back, r.error, "error");
  const data = (r as { data: ItemFields }).data;
  const quantity = whole(form.get("quantity")) ?? 0;
  if (Number.isNaN(quantity) || (data.kind === "firearm" && quantity > 1)) go(back, data.kind === "firearm" ? "A firearm is one item: quantity 0 or 1." : "Quantity is a whole number.", "error");
  const { data: item, error } = await db.from("inventory_items")
    .insert({ ...data, store_id: store.id, quantity }).select("id").single();
  if (error || !item) go(back, friendly(error?.message, error?.code), "error");
  if (data.kind === "firearm" && quantity > 0 && bookOn(store)) {
    // Straight on to its line in the book, filled in from the item.
    go(`/dashboard/book/new?store=${store.id}&item=${item!.id}`, `Added ${data.name} to inventory. Now write it in the bound book: check the details against the firearm and add who it came from.`);
  }
  go(`/dashboard/inventory/${item!.id}?store=${store.id}`, `Added ${data.name}.${data.kind === "firearm" && !bookOn(store) ? " Record it in your A&D bound book too." : ""}`);
}

export async function updateItem(storeId: string, id: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  const page = `/dashboard/inventory/${id}?store=${store.id}`;
  const r = readItem(form, localDate(store.timezone));
  if ("error" in r) go(page, r.error, "error");
  const { error, count } = await db.from("inventory_items").update((r as { data: ItemFields }).data, { count: "exact" })
    .eq("id", id).eq("store_id", store.id);
  if (error || !count) go(page, error ? friendly(error.message, error.code) : "That item was not found.", "error");
  go(page, "Saved.");
}

/** Received, sold, damaged, lost or stolen, and so on: one stock move with a reason. */
export async function adjustStock(storeId: string, id: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  const page = `/dashboard/inventory/${id}?store=${store.id}`;
  const reason = String(form.get("reason") ?? "") as MoveReason;
  if (!ADJUST_REASONS.some((r) => r.reason === reason)) go(page, "Pick a reason.", "error");
  const amount = Number(String(form.get("amount") ?? "").trim());
  const delta = signedDelta(reason, amount);
  if (delta === null) go(page, reason === "other" ? "Enter a change like 2 or -2." : "Enter how many, as a whole number.", "error");
  const cost = parseCents(form.get("unit_cost"));
  if (cost === undefined) go(page, "Check the unit cost: a number like 12.50, or blank.", "error");
  const { error } = await db.from("inventory_moves").insert({
    store_id: store.id, item_id: id, delta, reason, note: String(form.get("note") ?? "").trim().slice(0, 500) || null,
    unit_cost_cents: delta! > 0 ? cost : null,
  });
  if (error) go(page, error.message.includes("not enough stock") ? `Not enough stock for that: ${error.message.replace(/^.*not enough stock: /, "")}.`
    : error.message.includes("0 or 1") ? "A serialized firearm is one item: quantity 0 or 1." : "Could not save the change.", "error");
  const lostMsg = "Recorded as lost or stolen. Report it to ATF within 48 hours and to local police.";
  if (delta! < 0 && bookOn(store)) {
    // A firearm that left stock: go on to record where it went, on its line in the book.
    const { data: item } = await db.from("inventory_items").select("id, kind, serial, quantity").eq("id", id).eq("store_id", store.id)
      .maybeSingle<Pick<InventoryItem, "id" | "kind" | "serial" | "quantity">>();
    const line = item?.kind === "firearm" && item.quantity === 0 ? await openLineFor(db, store, item) : null;
    if (line) {
      go(`/dashboard/book/${line.id}?store=${store.id}${BOOK_KIND[reason] ? `&kind=${BOOK_KIND[reason]}` : ""}#dispose`,
        `${reason === "lost_stolen" ? lostMsg : "Stock updated."} Now record where it went in the bound book (line ${line.number}).`);
    }
  }
  go(page, reason === "lost_stolen" ? `${lostMsg} See the steps below.` : "Stock updated.");
}

/** A physical count: sets the quantity to what's on the shelf, as a count correction. */
export async function setCount(storeId: string, id: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  const page = `/dashboard/inventory/${id}?store=${store.id}`;
  const counted = whole(form.get("counted"));
  if (counted === null || Number.isNaN(counted)) go(page, "Enter the number you counted.", "error");
  const { data: item } = await db.from("inventory_items").select("quantity").eq("id", id).eq("store_id", store.id).single<{ quantity: number }>();
  if (!item) go(page, "That item was not found.", "error");
  if (String(item!.quantity) !== String(form.get("expected"))) go(page, "Stock changed while you were counting. Check the new number and count again.", "error");
  const delta = counted! - item!.quantity;
  if (delta === 0) go(page, "The count matches. Nothing to change.");
  const { error } = await db.from("inventory_moves").insert({
    store_id: store.id, item_id: id, delta, reason: "count", note: String(form.get("note") ?? "").trim().slice(0, 500) || "Shelf count",
  });
  if (error) go(page, error.message.includes("0 or 1") ? "A serialized firearm is one item: quantity 0 or 1." : "Could not save the count.", "error");
  go(page, `Count saved: ${counted} on hand (${delta > 0 ? "+" : ""}${delta}).`);
}

export async function setArchived(storeId: string, id: string, archived: boolean) {
  const { db, store } = await staffContext(storeId);
  await db.from("inventory_items").update({ archived }).eq("id", id).eq("store_id", store.id);
  go(`/dashboard/inventory/${id}?store=${store.id}`, archived ? "Archived. It no longer shows in the main list." : "Restored to the main list.");
}
