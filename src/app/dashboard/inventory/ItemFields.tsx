import { ITEM_KINDS, ITEM_KIND_LABEL } from "@/lib/inventory";
import type { InventoryItem } from "@/lib/types";

const money = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));

/** The item form fields, shared by "Add item" and the item page. Quantity is set only when adding. */
export function ItemFields({ item, today, withQuantity }: { item?: InventoryItem; today: string; withQuantity?: boolean }) {
  return (
    <>
      <div className="two">
        <div><label htmlFor="kind">Kind</label>
          <select id="kind" name="kind" defaultValue={item?.kind ?? "accessory"}>
            {ITEM_KINDS.map((k) => <option key={k} value={k}>{ITEM_KIND_LABEL[k]}</option>)}
          </select></div>
        <div><label htmlFor="condition">Condition</label>
          <select id="condition" name="condition" defaultValue={item?.condition ?? "new"}>
            <option value="new">New</option><option value="used">Used</option>
          </select></div>
      </div>
      <div><label htmlFor="name">Name</label>
        <input id="name" name="name" required maxLength={160} defaultValue={item?.name} placeholder="What it's called on the shelf" /></div>
      <div className="two">
        <div><label htmlFor="brand">Brand</label><input id="brand" name="brand" maxLength={80} defaultValue={item?.brand ?? ""} /></div>
        <div><label htmlFor="model">Model</label><input id="model" name="model" maxLength={80} defaultValue={item?.model ?? ""} /></div>
      </div>
      <div className="two">
        <div><label htmlFor="caliber">Caliber or gauge</label><input id="caliber" name="caliber" maxLength={40} defaultValue={item?.caliber ?? ""} /></div>
        <div><label htmlFor="serial">Serial number</label><input id="serial" name="serial" maxLength={60} autoComplete="off" defaultValue={item?.serial ?? ""} />
          <p className="fine" style={{ marginLeft: 0 }}>Required for firearms.</p></div>
      </div>
      <div className="two">
        <div><label htmlFor="upc">UPC (scan the barcode)</label><input id="upc" name="upc" inputMode="numeric" autoComplete="off" maxLength={20} defaultValue={item?.upc ?? ""} /></div>
        <div><label htmlFor="sku">SKU or store code</label><input id="sku" name="sku" maxLength={40} autoComplete="off" defaultValue={item?.sku ?? ""} /></div>
      </div>
      <div className="two">
        <div><label htmlFor="cost">Cost each ($)</label><input id="cost" name="cost" inputMode="decimal" defaultValue={money(item?.cost_cents)} /></div>
        <div><label htmlFor="price">Price each ($)</label><input id="price" name="price" inputMode="decimal" defaultValue={money(item?.price_cents)} /></div>
      </div>
      <div className="two">
        {withQuantity && <div><label htmlFor="quantity">Quantity on hand now</label><input id="quantity" name="quantity" type="number" min={0} max={99999} defaultValue={1} /></div>}
        <div><label htmlFor="reorder_point">Reorder when at or below</label><input id="reorder_point" name="reorder_point" type="number" min={0} max={99999} defaultValue={item?.reorder_point ?? ""} /></div>
        <div><label htmlFor="location">Location</label><input id="location" name="location" maxLength={60} defaultValue={item?.location ?? ""} placeholder="Case 2, back safe, wall B" /></div>
        <div><label htmlFor="received_on">Date received</label><input id="received_on" name="received_on" type="date" max={today} defaultValue={item?.received_on ?? today} /></div>
      </div>
      <div><label htmlFor="notes">Notes</label><textarea id="notes" name="notes" rows={2} maxLength={2000} defaultValue={item?.notes ?? ""} /></div>
    </>
  );
}

export const NotBoundBook = ({ bookOn = false, adding = false }: { bookOn?: boolean; adding?: boolean }) => (
  <p className="fine" style={{ marginLeft: 0 }}>
    {bookOn && adding
      ? "After you add a firearm, Caliber takes you to its line in the bound book, filled in from these details."
      : bookOn
      ? "Stock counts aren't the bound book. Each firearm also has its own line in the bound book: when one leaves stock, Caliber takes you to its line to record where it went."
      : "Caliber inventory is not your A&D bound book. Keep recording every firearm you receive and dispose of in your bound book."}
  </p>
);
