import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { allRows } from "@/lib/supabase/paged";
import { localDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { ITEM_KIND_LABEL, LOST_STOLEN_STEPS, exactScan, isAged, matchesSearch, stockState, stockValue } from "@/lib/inventory";
import { hasUpdate4, type InventoryItem } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";

export const metadata: Metadata = { title: "Inventory" };
export const dynamic = "force-dynamic";

const FILTERS = {
  all: "All",
  firearm: "Firearms",
  ammunition: "Ammunition",
  low: "Low or out",
  aged: "Aged 180+ days",
  archived: "Archived",
} as const;
type FilterKey = keyof typeof FILTERS;

export default async function Inventory({ searchParams }: { searchParams: Promise<{ store?: string; f?: string; q?: string; msg?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  if (!hasUpdate4(store)) {
    return (<><StaffHeader ctx={ctx} current="inventory" /><main><h1>Inventory</h1><Update4Notice what="Inventory" /></main></>);
  }
  const today = localDate(store.timezone);
  const f: FilterKey = sp.f && sp.f in FILTERS ? (sp.f as FilterKey) : "all";
  const items = await allRows<InventoryItem>((a, b) => db.from("inventory_items").select("*").eq("store_id", s)
    .eq("archived", f === "archived").order("name").order("id").range(a, b));
  const q = (sp.q ?? "").trim();
  // A scanned barcode, SKU or serial that matches exactly one item opens it.
  const hit = q ? exactScan(items, q) : undefined;
  if (hit) redirect(`/dashboard/inventory/${hit.id}?store=${s}`);

  const test: Record<FilterKey, (i: InventoryItem) => boolean> = {
    all: () => true,
    firearm: (i) => i.kind === "firearm" && i.quantity > 0,
    ammunition: (i) => i.kind === "ammunition",
    low: (i) => stockState(i) !== "ok" && (i.kind !== "firearm"),
    aged: (i) => isAged(i, today),
    archived: () => true,
  };
  const rows = items.filter(test[f]).filter((i) => !q || matchesSearch(i, q));
  const value = stockValue(f === "archived" ? [] : items);
  const lowCount = f === "archived" ? 0 : items.filter(test.low).length;
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data: lost } = await db.from("inventory_moves").select("item_id, at").eq("store_id", s).eq("reason", "lost_stolen").gte("at", since);
  const link = (k: FilterKey) => `/dashboard/inventory?store=${s}${k === "all" ? "" : `&f=${k}`}`;

  return (
    <>
      <StaffHeader ctx={ctx} current="inventory" />
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div>
            <h1>Inventory</h1>
            <p className="muted">{store.name} · stock, prices and locations. {store.book_enabled
              ? <>Each firearm also has its line in the <Link href={`/dashboard/book?store=${s}`}>bound book</Link>.</>
              : "Firearms still go in your A&D bound book."}</p>
            <div className="row">
              <Link className="btn" href={`/dashboard/inventory/new?store=${s}`}>Add item</Link>
              <Link className="btn alt" href={`/dashboard/inventory/export?store=${s}`}>Export CSV</Link>
              {canManage(role) && <Link className="btn alt" href={`/dashboard/import?store=${s}`}>Import a list</Link>}
            </div>
          </div>
          <form className="row">
            <input type="hidden" name="store" value={s} />
            {f !== "all" && <input type="hidden" name="f" value={f} />}
            <input name="q" defaultValue={q} placeholder="Scan a barcode or search" aria-label="Scan a barcode or search" autoFocus autoComplete="off" style={{ width: 280 }} />
            <button type="submit">Find</button>
          </form>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {(lost ?? []).length > 0 && (
          <div className="card alert-card" role="alert">
            <b>{(lost ?? []).length === 1 ? "An item was" : `${(lost ?? []).length} items were`} marked lost or stolen in the last 14 days.</b>
            <p className="muted" style={{ margin: "4px 0 0" }}>For a firearm: {LOST_STOLEN_STEPS.join(" ")}</p>
          </div>
        )}

        <div className="stats">
          <div><b>{items.length}</b><span className="muted">{f === "archived" ? "Archived items" : "Items"}</span></div>
          <div><b>{value.units}</b><span className="muted">Units on hand</span></div>
          <div><b>{formatMoney(value.cost)}</b><span className="muted">Value at cost{value.noCost ? ` (${value.noCost} without cost)` : ""}</span></div>
          <div><b>{formatMoney(value.retail)}</b><span className="muted">Value at retail</span></div>
          <div><b className={lowCount ? "err" : ""}>{lowCount}</b><span className="muted">Low or out</span></div>
        </div>

        <nav className="row" aria-label="Filter">
          {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
            <Link key={k} className={k === f ? "btn" : "btn alt"} aria-current={k === f ? "true" : undefined} href={link(k)}>{FILTERS[k]}</Link>
          ))}
        </nav>

        <div style={{ marginTop: 16 }}>
          {rows.length === 0 ? (
            <p className="muted">{items.length === 0 && f === "all"
              ? <>No items yet. Add your first item{canManage(role) ? <>, or <Link href={`/dashboard/import?store=${s}`}>import your stock list</Link> from a spreadsheet</> : ""}.</>
              : "Nothing matches."}</p>
          ) : (
            <div className="card scroll" style={{ padding: 0 }}>
              <table>
                <thead><tr><th>Item</th><th>Kind</th><th>Codes</th><th>Location</th><th style={{ textAlign: "right" }}>On hand</th><th style={{ textAlign: "right" }}>Price</th></tr></thead>
                <tbody>
                  {rows.map((i) => {
                    const st = stockState(i);
                    return (
                      <tr key={i.id}>
                        <td><Link href={`/dashboard/inventory/${i.id}?store=${s}`}><b>{i.name}</b></Link>
                          <div className="muted">{[i.brand, i.model, i.caliber, i.condition === "used" ? "Used" : null].filter(Boolean).join(" · ")}</div></td>
                        <td>{ITEM_KIND_LABEL[i.kind]}</td>
                        <td className="muted">{[i.sku && `SKU ${i.sku}`, i.upc && `UPC ${i.upc}`, i.serial && `SN ${i.serial}`].filter(Boolean).join(" · ") || "—"}</td>
                        <td>{i.location ?? "—"}</td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {i.quantity}{" "}
                          {i.kind !== "firearm" && st === "out" && <span className="pill late">Out</span>}
                          {i.kind !== "firearm" && st === "low" && <span className="pill arrived">Low</span>}
                          {isAged(i, today) && <span className="pill">Aged</span>}
                        </td>
                        <td style={{ textAlign: "right" }}>{formatMoney(i.price_cents)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
