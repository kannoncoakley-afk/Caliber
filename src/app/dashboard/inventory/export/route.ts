import { staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import { hasUpdate4, type InventoryItem } from "@/lib/types";

export const dynamic = "force-dynamic";

const COLS: (keyof InventoryItem)[] = [
  "name", "kind", "brand", "model", "caliber", "condition", "sku", "upc", "serial", "location",
  "quantity", "cost_cents", "price_cents", "reorder_point", "received_on", "archived", "notes",
];

export async function GET(req: Request) {
  const { db, store } = await staffContext(new URL(req.url).searchParams.get("store") ?? undefined);
  if (!hasUpdate4(store)) return new Response("Run database update 0004 first.\n", { status: 409 });
  const out: InventoryItem[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("inventory_items").select("*").eq("store_id", store.id).order("name").range(from, from + 999);
    out.push(...((data ?? []) as InventoryItem[]));
    if (!data || data.length < 1000) break;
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
