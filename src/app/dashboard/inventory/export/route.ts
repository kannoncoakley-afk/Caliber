import { staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import { allRows, downloadFailed } from "@/lib/supabase/paged";
import { hasUpdate4, type InventoryItem } from "@/lib/types";

export const dynamic = "force-dynamic";

const COLS: (keyof InventoryItem)[] = [
  "name", "kind", "brand", "model", "caliber", "condition", "sku", "upc", "serial", "location",
  "quantity", "cost_cents", "price_cents", "reorder_point", "received_on", "archived", "notes",
];

export async function GET(req: Request) {
  const { db, store } = await staffContext(new URL(req.url).searchParams.get("store") ?? undefined);
  if (!hasUpdate4(store)) return new Response("Run database update 0004 first.\n", { status: 409 });
  let out: InventoryItem[];
  try {
    out = await allRows<InventoryItem>((a, b) =>
      db.from("inventory_items").select("*").eq("store_id", store.id).order("name").order("id").range(a, b), 500);
  } catch {
    return downloadFailed();
  }
  const body = toCsv(COLS as string[], out.map((i) => COLS.map((c) => i[c] as unknown)));
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caliber-${store.slug}-inventory.csv"`,
      "cache-control": "no-store",
    },
  });
}
