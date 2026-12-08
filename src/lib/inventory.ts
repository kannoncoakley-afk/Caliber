/**
 * Inventory: stock on hand, prices and locations. Every change in stock is a move with a
 * reason. This is not the A&D bound book: firearms also go in the store's bound book.
 */
import { daysBetween } from "@/lib/dates";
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
