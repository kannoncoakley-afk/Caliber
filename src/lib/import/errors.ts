/**
 * What the database says when it refuses part of an import, in plain words, with the file's
 * row when the error names one ("row 12: ..."). Rows are checked by the same rules before
 * they're sent, so these are rare: something changed in Caliber meanwhile, or the database
 * update hasn't been run.
 */

export interface ImportError {
  error: string;
  /** The file's row the error is about. */
  row?: number;
}

const cap = (s: string) => {
  const t = s.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".") : t;
};

/** Words for the columns named in check constraints ("inventory_items_upc_check"). */
const COLUMN_WORDS: [RegExp, string][] = [
  [/cost_cents/, "cost"], [/price_cents/, "price"], [/reorder_point/, "reorder point"], [/received_on|acquired_on/, "date received"],
  [/acquired_from_name/, "name it was received from"], [/acquired_from_address/, "address it was received from"],
  [/acquired_from_license/, "license number it was received from"], [/acquired_from/, "received-from details"],
  [/brought_forward/, "where it's recorded now"], [/firearm_serial/, "serial number"], [/upc/, "UPC"], [/sku/, "SKU"],
  [/manufacturer/, "manufacturer"], [/importer/, "importer"], [/model/, "model"], [/serial/, "serial number"],
  [/caliber/, "caliber"], [/type/, "type"], [/brand/, "brand"], [/location/, "location"], [/notes?_/, "note"],
  [/quantity/, "quantity"], [/name/, "name"],
];

export function importDbError(message?: string | null, code?: string | null, details?: string | null): ImportError {
  const raw = (message ?? "").trim();
  const m = /^row (\d+):\s*([\s\S]*)$/i.exec(raw);
  const row = m ? Number(m[1]) : undefined;
  const inner = m ? m[2].trim() : raw;
  const about = `${details ?? ""} ${inner}`;
  const say = (text: string): ImportError => (row ? { error: `Row ${row}: ${cap(text)}`, row } : { error: cap(text) });

  if (code === "PGRST202" || code === "PGRST205" || code === "42883" || code === "42P01" || /schema cache|does not exist/i.test(inner)) {
    return { error: "Run database update 0007 first. The Import page shows how." };
  }
  switch (code) {
    case "23505":
      if (/book_entries_on_hand/.test(about)) {
        return say("a firearm with this serial number and manufacturer is already on hand in your bound book. It may be in the file twice, or already brought forward");
      }
      if (/book_entries_item_on_hand/.test(about)) return say("that inventory item is already tied to a bound book line on hand");
      if (/inventory_items_sku/.test(about)) return say("another item in inventory already has this SKU. Change it in the file, or leave it blank");
      return say("this is already in Caliber");
    case "23514": {
      const c = /"?([a-z0-9_]+_check|inventory_firearm_serial|book_acquired_from)"?/.exec(about)?.[1] ?? "";
      const words = COLUMN_WORDS.find(([re]) => re.test(c))?.[1];
      return say(words ? `the ${words} isn't something Caliber can take as written. Check it in the file` : "a value isn't something Caliber can take as written. Check this row in the file");
    }
    case "23502":
      return say("a required value is blank. Check this row in the file");
    case "22P02": case "22007": case "22008": case "22003": case "22001":
      return say("a value isn't in a form Caliber can read. Check this row in the file");
    case "57014":
      return say("Caliber took too long to save this batch. Try again");
    case "40001": case "40P01": case "55P03":
      return say("Caliber was busy with another change. Try again");
    case "42501":
      return say("you don't have permission to do that in this store");
    case "P0001":
      return say(inner || "Caliber couldn't save this");
  }
  if (!code && !raw) return say("Caliber couldn't be reached. Check the connection and try again");
  return say("Caliber couldn't save this. Try again");
}
