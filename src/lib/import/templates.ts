/**
 * Files to start from: a blank template for each kind of list, and a practice file with made-up
 * rows to try the import in a demo store. Practice rows are marked (serials and SKUs start with
 * PRACTICE-) so they can never go into a real store's records.
 */
import { toCsv } from "@/lib/csv";
import type { ImportKind } from "@/lib/import/fields";
import type { RowPlan } from "@/lib/import/plan";

export const PRACTICE_MARK = "PRACTICE-";

const FIREARM_HEADER = [
  "Manufacturer", "Importer", "Model", "Serial number", "Type", "Caliber or gauge", "Date received", "Received from", "Address",
  "License number", "Page", "Line", "Condition", "Cost", "Price", "Location", "Inventory notes",
];

const STOCK_HEADER = [
  "Item name", "Kind", "Brand", "Model", "Caliber or gauge", "SKU", "UPC", "Quantity", "Cost", "Price", "Reorder at", "Location",
  "Condition", "Notes",
];

const FIREARM_PRACTICE: string[][] = [
  ["Glock", "", "19 Gen5", "PRACTICE-0001", "Pistol", "9mm", "3/14/2024", "Sample Distributors Inc", "", "1-23-456-78-9A-12345", "1", "1", "New", "489.00", "579.99", "Case 1", ""],
  ["Smith & Wesson", "", "M&P Shield Plus", "PRACTICE-0002", "Pistol", "9mm", "5/2/2024", "Pat Example", "123 Main St, Des Moines, IA 50309", "", "1", "4", "Used", "300", "429.99", "Case 1", "Trade-in"],
  ["Ruger", "", "10/22 Carbine", "PRACTICE-0003", "Rifle", ".22 LR", "6/20/2024", "Sample Distributors Inc", "", "1-23-456-78-9A-12345", "1", "7", "New", "249.00", "319.99", "Rack A", ""],
  ["Remington", "", "870 Express", "PRACTICE-0004", "Shotgun", "12 ga", "8/9/2024", "Sam Specimen", "45 Oak Ave, Ames, IA 50010", "", "2", "2", "Used", "180", "279.99", "Rack B", ""],
  ["Henry", "", "Big Boy Steel", "PRACTICE-0005", "Rifle", ".357 Mag", "10/1/2024", "Sample Distributors Inc", "", "1-23-456-78-9A-12345", "2", "5", "New", "675.00", "829.99", "Rack A", ""],
  // Left without who it came from, to show how a row that needs fixing looks.
  ["Taurus", "", "G3c", "PRACTICE-0006", "Pistol", "9mm", "11/15/2024", "", "", "", "2", "9", "New", "199.00", "259.99", "Case 2", ""],
];

const STOCK_PRACTICE: string[][] = [
  ["Federal 9mm 115gr FMJ, 50 rounds", "Ammunition", "Federal", "American Eagle", "9mm", "PRACTICE-A1", "", "24", "13.50", "18.99", "6", "Shelf A", "New", ""],
  ["Vortex Crossfire II 3-9x40", "Optic", "Vortex", "Crossfire II", "", "PRACTICE-A2", "", "3", "99.00", "149.99", "1", "Case 3", "New", ""],
  ["Magpul PMAG 30 Gen M3", "Part", "Magpul", "PMAG 30", "5.56 NATO", "PRACTICE-A3", "", "18", "9.75", "15.99", "5", "Wall B", "New", ""],
  ["Range bag, black", "Accessory", "Allen", "", "", "PRACTICE-A4", "", "4", "22.00", "39.99", "2", "Wall C", "New", ""],
  ["Store logo cap", "Apparel", "", "", "", "PRACTICE-A5", "", "12", "6.00", "19.99", "", "Counter", "New", "Embroidered"],
];

/** A blank template (just the headings), or the practice file. */
export function templateCsv(kind: ImportKind, practice: boolean): string {
  return kind === "firearms"
    ? toCsv(FIREARM_HEADER, practice ? FIREARM_PRACTICE : [])
    : toCsv(STOCK_HEADER, practice ? STOCK_PRACTICE : []);
}

export const templateName = (kind: ImportKind, practice: boolean) =>
  `caliber-${practice ? "practice" : "template"}-${kind === "firearms" ? "firearms" : "stock"}.csv`;

/** A row from the practice file. */
export const isPracticeRow = (r: Pick<RowPlan, "serial" | "sku">) =>
  [r.serial, r.sku].some((v) => !!v && v.trim().toUpperCase().startsWith(PRACTICE_MARK));

/** Practice rows only go into a demo store: anywhere else they need fixing (removing). */
export function guardPractice(rows: RowPlan[], isDemo: boolean): RowPlan[] {
  if (isDemo) return rows;
  return rows.map((r) => (r.status !== "skip" && isPracticeRow(r)
    ? {
      ...r, status: "problem", send: null, column: r.serial?.toUpperCase().startsWith(PRACTICE_MARK) ? "Serial number" : "SKU",
      reason: "This is a made-up row from Caliber's practice file. Try the practice file in a demo store (Settings, Demo store), not in your real records.",
    }
    : r));
}
