import { canManage, staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import { formatDay, localDate } from "@/lib/dates";
import { loadImportReport, oldPlace } from "@/lib/import-data";
import { hasUpdate6, type ImportRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

/** What an import brought in, row by row; or (view=closeout) the list for closing out the old record. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const { db, store, role } = await staffContext(url.searchParams.get("store") ?? undefined);
  if (!canManage(role)) return new Response("Only an owner or manager can download an import's report.\n", { status: 403 });
  if (!hasUpdate6(store) || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found.\n", { status: 404 });
  const { data } = await db.from("imports").select("*").eq("id", id).eq("store_id", store.id).maybeSingle();
  const imp = data as ImportRecord | null;
  if (!imp) return new Response("Not found.\n", { status: 404 });
  const { rows, complete } = await loadImportReport(db, imp.id);
  if (!complete) return new Response("Caliber couldn't read all of this import just now. Try the download again.\n", { status: 503 });
  const day = (iso: string | null) => formatDay(localDate(store.timezone, new Date(iso ?? imp.started_at)));
  const closeout = url.searchParams.get("view") === "closeout";

  const body = closeout
    ? toCsv(
      ["Old record", "Manufacturer", "Importer", "Model", "Serial", "Type", "Caliber or gauge", "Disposition to write", "Date", "New line"],
      rows.filter((r) => r.entry_id).map((r) => [
        oldPlace(r.brought_forward, imp.source) || `Row ${r.row_number}`, r.manufacturer, r.importer, r.model, r.serial, r.type, r.caliber,
        "Transferred to electronic record", day(r.entered_at), r.entry_number,
      ]))
    : toCsv(
      ["Row in file", "Bound book line", "Manufacturer", "Model", "Serial", "Brought forward from", "Tied to line", "Inventory item", "Kind", "On hand", "Tied to item"],
      rows.map((r) => [
        r.row_number, r.entry_number ?? "", r.manufacturer ?? "", r.model ?? "", r.serial ?? "", r.brought_forward ?? "",
        r.linked_entry_number ?? "", r.item_name ?? "", r.item_kind ?? "", r.item_id ? r.item_quantity ?? 0 : "", r.linked_item_name ?? "",
      ]));
  return new Response(`﻿${body}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caliber-${store.slug}-import-${imp.number}${closeout ? "-close-out" : ""}.csv"`,
      "cache-control": "no-store",
    },
  });
}
