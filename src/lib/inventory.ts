/**
 * Inventory: stock on hand, prices and locations. Every change in stock is a move with a
 * reason. This is not the A&D bound book: firearms also go in the store's bound book.
 */
import { daysBetween, isDateString } from "@/lib/dates";
import type { InventoryItem, ItemKind, MoveReason } from "@/lib/types";

export const ITEM_KIND_LABEL: Record<ItemKind, string> = {
  firearm: "Firearm",
  ammunition: "Ammunition",
  optic: "Optic",
  part: "Part",
  accessory: "Accessory",
  apparel: "Apparel",
  other: "Other",
};

export const ITEM_KINDS = Object.keys(ITEM_KIND_LABEL) as ItemKind[];

export const MOVE_REASON_LABEL: Record<MoveReason, string> = {
  opening: "Starting count",
  received: "Received",
  returned: "Returned to stock",
  sold: "Sold",
  used_in_repair: "Used in a repair",
  damaged: "Damaged or expired",
  lost_stolen: "Lost or stolen",
  transferred_out: "Transferred out",
  count: "Count correction",
  other: "Other",
};

/** What an item is, as entered: everything but its stock, which moves with a reason. */
export type ItemFields = Omit<InventoryItem, "id" | "store_id" | "quantity" | "archived" | "created_at" | "updated_at">;

/** An item's fields from the item form or a row of an import: amounts already in cents. */
export type ItemInput = { [K in keyof ItemFields]?: ItemFields[K] | string | null };

/** The longest each text can be (the database holds the same limits). */
export const ITEM_MAX = { name: 160, brand: 80, model: 80, caliber: 40, serial: 60, sku: 40, location: 60, notes: 2000 } as const;

const ITEM_TEXT_LABEL: Record<keyof typeof ITEM_MAX, string> = {
  name: "name", brand: "brand", model: "model", caliber: "caliber", serial: "serial number", sku: "SKU",
  location: "location", notes: "notes",
};

const isCents = (v: unknown) => v == null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000_000);

/**
 * Checks an item. Returns the cleaned fields, or the first problem in plain words and the
 * field it's about. A blank date received means today.
 */
export function checkItem(x: ItemInput, today: string): { data: ItemFields } | { error: string; field: keyof ItemFields } {
  const fail = (field: keyof ItemFields, error: string) => ({ error, field });
  const text = (k: keyof typeof ITEM_MAX) => {
    const v = x[k] == null ? "" : String(x[k]).trim();
    return v === "" ? null : v;
  };
  const kind = String(x.kind ?? "") as ItemKind;
  if (!ITEM_KINDS.includes(kind)) return fail("kind", "Pick what kind of item this is.");
  const name = text("name") ?? "";
  if (name.length < 2 || name.length > ITEM_MAX.name) return fail("name", "Give the item a name (2 to 160 characters).");
  const t: Partial<Record<keyof typeof ITEM_MAX, string | null>> = { name };
  for (const k of ["brand", "model", "caliber", "serial", "sku", "location", "notes"] as const) {
    t[k] = text(k);
    if ((t[k] ?? "").length > ITEM_MAX[k]) return fail(k, `The ${ITEM_TEXT_LABEL[k]} is too long (${ITEM_MAX[k]} characters at most).`);
  }
  const upc = String(x.upc ?? "").replace(/\s/g, "") || null;
  if (upc && !/^\d{6,14}$/.test(upc)) return fail("upc", "A UPC is 6 to 14 digits. Scan it or leave it blank.");
  if (kind === "firearm" && !t.serial) return fail("serial", "A firearm needs its serial number.");
  if (!isCents(x.cost_cents)) return fail("cost_cents", "Check the cost and price: numbers like 24.99.");
  if (!isCents(x.price_cents)) return fail("price_cents", "Check the cost and price: numbers like 24.99.");
  const reorder = x.reorder_point ?? null;
  if (reorder !== null && !(Number.isInteger(reorder) && (reorder as number) >= 0 && (reorder as number) <= 100_000)) {
    return fail("reorder_point", "The reorder point is a whole number up to 100,000, or blank.");
  }
  const received = String(x.received_on ?? "").trim() || today;
  if (!isDateString(received) || received > today || received < "1900-01-01") {
    return fail("received_on", "Check the date received. It can't be in the future.");
  }
  return {
    data: {
      kind, name, condition: x.condition === "used" ? "used" : "new", upc, serial: t.serial ?? null,
      brand: t.brand ?? null, model: t.model ?? null, caliber: t.caliber ?? null, sku: t.sku ?? null,
      location: t.location ?? null, cost_cents: (x.cost_cents as number | null | undefined) ?? null,
      price_cents: (x.price_cents as number | null | undefined) ?? null, reorder_point: reorder as number | null,
      received_on: received, notes: t.notes ?? null,
    },
  };
}

/** Reasons staff pick when adjusting stock: +1 adds, -1 removes, 0 keeps the sign typed. */
export const ADJUST_REASONS: { reason: MoveReason; sign: 1 | -1 | 0 }[] = [
  { reason: "received", sign: 1 },
  { reason: "sold", sign: -1 },
  { reason: "returned", sign: 1 },
  { reason: "damaged", sign: -1 },
  { reason: "transferred_out", sign: -1 },
  { reason: "lost_stolen", sign: -1 },
  { reason: "other", sign: 0 },
];

/** The signed change for a reason and the amount staff typed. Null if it makes no sense. */
export function signedDelta(reason: MoveReason, amount: number): number | null {
  const r = ADJUST_REASONS.find((x) => x.reason === reason);
  if (!r || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100_000) return null;
  if (r.sign === 0) return amount;
  return r.sign * Math.abs(amount);
}

/** Items older than this with stock left count as aged: money tied up on the shelf. */
export const AGED_DAYS = 180;

export type StockState = "out" | "low" | "ok";

export function stockState(i: Pick<InventoryItem, "quantity" | "reorder_point">): StockState {
  if (i.quantity <= 0) return "out";
  if (i.reorder_point != null && i.quantity <= i.reorder_point) return "low";
  return "ok";
}

export function isAged(i: Pick<InventoryItem, "quantity" | "received_on">, today: string): boolean {
  return i.quantity > 0 && daysBetween(i.received_on, today) >= AGED_DAYS;
}

/** Units on hand and their value at cost and at retail. Items without a cost or price are counted. */
export function stockValue(items: Pick<InventoryItem, "quantity" | "cost_cents" | "price_cents">[]) {
  let units = 0, cost = 0, retail = 0, noCost = 0, noPrice = 0;
  for (const i of items) {
    if (i.quantity <= 0) continue;
    units += i.quantity;
    if (i.cost_cents == null) noCost++; else cost += i.cost_cents * i.quantity;
    if (i.price_cents == null) noPrice++; else retail += i.price_cents * i.quantity;
  }
  return { units, cost, retail, noCost, noPrice };
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase();

/** Search across names, numbers and locations. Every word must match somewhere. */
export function matchesSearch(i: InventoryItem, q: string): boolean {
  const hay = [i.name, i.brand, i.model, i.sku, i.upc, i.serial, i.caliber, i.location].map(norm).join(" ");
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** A scanner reads a UPC, SKU or serial: the one item it matches exactly, if only one does. */
export function exactScan(items: InventoryItem[], code: string): InventoryItem | undefined {
  const c = code.trim().toLowerCase();
  if (!c) return undefined;
  const hits = items.filter((i) => [i.upc, i.sku, i.serial].some((v) => norm(v) === c));
  return hits.length === 1 ? hits[0] : undefined;
}

export const LOST_STOLEN_STEPS = [
  "Report a lost or stolen firearm to ATF within 48 hours of finding it missing: call 1-888-930-9275 and send ATF Form 3310.11.",
  "Report it to your local police.",
  "Record it in your A&D bound book with the ATF incident number.",
];
