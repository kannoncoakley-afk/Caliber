/**
 * Turning a matched sheet into what gets written. Every row is checked by the same rules as a
 * line or item entered by hand. Rows already in Caliber, or already gone from the store, are
 * left out; problems are named by row and column so they can be fixed in the file. The server
 * checks every row again (checkSendRow) before anything is written.
 */
import { checkEntry, makerKey, sameMaker, type EntryFields } from "@/lib/book";
import { isDateString } from "@/lib/dates";
import { checkItem, ITEM_KINDS, type ItemFields } from "@/lib/inventory";
import type { ItemKind } from "@/lib/types";
import type { FieldKey, ImportKind } from "@/lib/import/fields";
import type { Match } from "@/lib/import/match";
import type { Cell, Sheet, SheetRow } from "@/lib/import/sheet";
import {
  cellText, dateDamage, dateOrder, findLicense, fixZip, isNoSerial, isSheetError, isYes, onlyLicense, parseDate, parseMoney,
  parseSerial, parseUpc, parseWhole, suggestCondition, suggestKind, suggestPresence, suggestType, type DateOrder, type Presence,
} from "@/lib/import/values";

export interface ImportOptions {
  kind: ImportKind;
  toBook: boolean;
  toInventory: boolean;
  /** Where the firearms are recorded now ("Paper bound book, volume 2"). */
  source: string;
  fileName: string;
  /** The store's date today (YYYY-MM-DD). */
  today: string;
  date1904: boolean;
  /** Stock rows without a kind of their own. */
  defaultKind: ItemKind;
  /** Rows without a condition of their own. */
  defaultCondition: "new" | "used";
}

/** The person's choice for each different value in a column (keyed by valueKey). */
export interface ValueChoices {
  type: Record<string, string>;
  kind: Record<string, ItemKind>;
  condition: Record<string, "new" | "used">;
  status: Record<string, Presence>;
}

export const noChoices = (): ValueChoices => ({ type: {}, kind: {}, condition: {}, status: {} });

/** The same value however it's spaced or capitalized. */
export const valueKey = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();

export type ItemPayload = ItemFields & { quantity: number };

/** One row as sent to the server: what to add and what to link. */
export interface SendRow {
  row: number;
  item?: ItemPayload;
  entry?: EntryFields;
  link_item?: string;
  link_entry?: string;
}

export interface RowPlan {
  /** The row's number in the file. */
  row: number;
  /** How the row is listed: "Glock 19, serial ABC123", or the item's name. */
  label: string;
  status: "ready" | "skip" | "problem";
  /** Why it's left out, or what to fix. */
  reason: string | null;
  /** The column the problem is in. */
  column: string | null;
  warnings: string[];
  send: SendRow | null;
  serial: string | null;
  maker: string | null;
  model: string | null;
  sku: string | null;
  upc: string | null;
  name: string | null;
  /** The "brought forward from" text written on the line. */
  ref: string | null;
  /** Where the serial number and SKU are in the file, for problems found after drafting: "D (Serial No.)". */
  at?: { serial?: string; sku?: string };
}

/** What import_existing returns: lines on hand and active items that match the file. */
export interface Existing {
  lines: { id: string; number: number; serial: string; manufacturer: string; model?: string; item_id: string | null; brought_forward?: string | null }[];
  items: { id: string; kind: ItemKind; name: string; brand: string | null; serial: string | null; sku: string | null; upc: string | null; open_line: number | null }[];
}

// Reading a row ------------------------------------------------------------------------------

/** "N/A", "none", "-" and the like in an optional column mean blank. (Not for serials or models, where "None" means something.) */
const isBlankish = (s: string) => /^(n\/?a|none|null|nil|unknown|-+|—|–|\.|\?)$/i.test(s.trim());

/** Words in a disposition column that don't mean the firearm has gone. */
const notGone = (s: string) => isBlankish(s) || /^(open|on hand|in stock|available|active|no|false|0|not sold|unsold|in inventory|here)$/i.test(s.trim());

class RowReader {
  readonly warnings: string[] = [];
  problem: { reason: string; column: string } | null = null;

  constructor(
    private readonly row: SheetRow,
    private readonly cols: Map<FieldKey, number[]>,
    private readonly headers: string[],
    private readonly letters: string[],
  ) {}

  cells(f: FieldKey): { cell: Cell | undefined; col: number }[] {
    return (this.cols.get(f) ?? []).map((col) => ({ cell: this.row.cells[col], col }));
  }

  cell(f: FieldKey): Cell | undefined {
    return this.cells(f).find((c) => cellText(c.cell) !== "")?.cell;
  }

  header(f: FieldKey): string {
    return (this.cols.get(f) ?? []).map((c) => this.headers[c]).join(" / ");
  }

  /** Where a field is in the file, to point at it: "D (Serial No.)", the column holding the value when there are several. */
  where(f: FieldKey): string {
    const cols = this.cols.get(f) ?? [];
    const used = cols.find((c) => cellText(this.row.cells[c]) !== "");
    return (used !== undefined ? [used] : cols).map((c) => columnName(this.letters[c], this.headers[c])).join(" / ");
  }

  /** The column letter of the first of a field's columns that has a value. */
  letterOf(f: FieldKey, header: string): string {
    const col = (this.cols.get(f) ?? []).find((c) => this.headers[c] === header && cellText(this.row.cells[c]) !== "");
    return col === undefined ? "" : this.letters[col];
  }

  fail(f: FieldKey | string, reason: string) {
    if (!this.problem) this.problem = { reason, column: this.cols.has(f as FieldKey) ? this.where(f as FieldKey) : f };
  }

  /**
   * An optional inventory detail that can't be read is left blank, with a warning, rather than
   * holding up the row. (Bound book details are never soft: they must be right.)
   */
  soft(f: FieldKey, label: string, error: string): null {
    const why = /shows #|instead of/.test(error) ? "the spreadsheet shows an error instead of a value"
      : /into a date/.test(error) ? "the spreadsheet turned it into a date"
      : /digits are lost|stored as a number/.test(error) ? "the spreadsheet rounded it to a number like 1.23E+11 and lost digits"
      : /below zero/.test(error) ? "it's below zero"
      : /more than/.test(error) ? "it's too large"
      : /6 to 14 digits/.test(error) ? "it isn't 6 to 14 digits"
      : "Caliber couldn't read it";
    this.warnings.push(`${label} left blank: ${why}.`);
    return null;
  }

  /**
   * Text from a column. `optional`: "N/A" and the like count as blank. `what`: a cell a
   * spreadsheet turned into a date is a problem. `soft`: a label, to leave it blank with a warning instead.
   */
  text(f: FieldKey, o: { optional?: boolean; lines?: boolean; what?: string; soft?: string } = {}): string | null {
    const c = this.cell(f);
    const v = cellText(c, o.lines);
    if (!v) return null;
    if (isSheetError(v)) {
      const msg = `The spreadsheet shows ${v} here instead of a value. Fix it in the file.`;
      return o.soft ? this.soft(f, o.soft, msg) : (this.fail(f, msg), null);
    }
    if (o.optional && isBlankish(v)) return null;
    if (c?.date && (o.what || o.soft)) {
      const msg = dateDamage(v, o.what ?? o.soft!.toLowerCase());
      return o.soft ? this.soft(f, o.soft, msg) : (this.fail(f, msg), null);
    }
    return v;
  }

  /** Every column of a multi-column field, as "Header value" pairs. */
  pairs(f: FieldKey): { header: string; value: string }[] {
    return this.cells(f).map(({ cell, col }) => ({ header: this.headers[col], value: cellText(cell) })).filter((p) => p.value !== "" && !isBlankish(p.value));
  }

  parsed<T>(f: FieldKey, r: { value: T; note?: string } | { error: string } | null, soft?: string): T | null {
    if (!r) return null;
    if ("error" in r) return soft ? this.soft(f, soft, r.error) : (this.fail(f, r.error), null);
    if (r.note) this.warnings.push(r.note);
    return r.value;
  }
}

/** "Paper bound book, Page 12, Line 7", or the file and row when no column says where. At most 200 characters. */
export function broughtForward(source: string, refs: { header: string; value: string }[], fileName: string, row: number): string {
  const parts = refs.map((r) => (/[#:]$/.test(r.header) ? `${r.header}${r.value}` : `${r.header} ${r.value}`));
  const where = parts.length ? parts.join(", ") : `row ${row} of ${fileName || "the imported file"}`;
  const s = `${source.trim()}, ${where}`.replace(/\s+/g, " ");
  return s.length > 200 ? `${s.slice(0, 199).trimEnd()}…` : s;
}

/** A license number as written in a license column: "FFL# 1-23-..." gives "1-23-...". */
const licenseText = (s: string) => s.replace(/^(ffl|license|lic\.?|licence)\s*(number|no\.?|num|#)?\s*[:#]?\s*/i, "").replace(/^#\s*/, "").replace(/\s/g, "").toUpperCase();

/** "John Smith, 123 Main St, Town, ST" or with a line break: the name, the address, and any license number in it. */
export function splitCombined(v: string): { name: string | null; address: string | null; license: string | null } {
  const license = findLicense(v);
  let rest = v;
  if (license) {
    const loose = license.replace(/-/g, "").split("").join("[\\s-]?");
    rest = rest.replace(new RegExp(`(?:\\b(?:ffl|license|lic|licence)\\b\\.?\\s*(?:number|no\\.?|#)?\\s*[:#]?\\s*)?${loose}`, "i"), " ");
  }
  rest = rest.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/^[\s,;]+|[\s,;]+$/g, "");
  const cut = rest.includes("\n") ? rest.indexOf("\n") : rest.indexOf(",");
  const name = (cut >= 0 ? rest.slice(0, cut) : rest).trim().replace(/[,;]+$/, "");
  const address = cut >= 0 ? rest.slice(cut + 1).replace(/\n/g, ", ").replace(/^[\s,]+/, "").trim() : "";
  return { name: name || null, address: address || null, license };
}

const ENTRY_COLUMNS: Record<keyof EntryFields, FieldKey[]> = {
  manufacturer: ["manufacturer"], importer: ["importer"], model: ["model"], serial: ["serial"], type: ["type"], caliber: ["caliber"],
  acquired_on: ["received"],
  acquired_from_name: ["from_name", "from_business", "from_first", "from_middle", "from_last", "from_combined"],
  acquired_from_address: ["from_address", "from_street", "from_street2", "from_city", "from_state", "from_zip", "from_address_or_license", "from_combined", "from_license"],
  acquired_from_license: ["from_license", "from_address_or_license", "from_combined"],
  brought_forward: ["ref"], note: ["book_note"],
};

const ITEM_COLUMNS: Record<keyof ItemFields, FieldKey[]> = {
  kind: ["kind"], name: ["name", "manufacturer", "brand", "model"], brand: ["brand", "manufacturer"], model: ["model"],
  caliber: ["caliber"], serial: ["serial"], sku: ["sku"], upc: ["upc"], condition: ["condition"], location: ["location"],
  cost_cents: ["cost", "cost_cents"], price_cents: ["price", "price_cents"], reorder_point: ["reorder_point"],
  received_on: ["received"], notes: ["item_notes"],
};

const TOTAL_ROW = /^(grand\s+)?(sub\s*)?totals?\b|^(sum|count)\s*:/i;

/** Each different value in a column, with how many rows have it (most first). For the type, kind, condition and status choices. */
export function distinctValues(sheet: Sheet, match: Match, field: FieldKey): { value: string; key: string; count: number }[] {
  const counts = new Map<string, { value: string; count: number }>();
  match.fields.forEach((f, col) => {
    if (f !== field) return;
    for (let r = match.headerIndex + 1; r < sheet.rows.length; r++) {
      const v = cellText(sheet.rows[r].cells[col]);
      if (!v) continue;
      const k = valueKey(v);
      const e = counts.get(k);
      if (e) e.count++; else counts.set(k, { value: v, count: 1 });
    }
  });
  return [...counts.entries()].map(([key, e]) => ({ key, ...e })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** A column as it's pointed out: "D (Serial No.)", or "D" when the file has no heading for it. */
export const columnName = (letter: string, header: string) => (!header || header === `Column ${letter}` ? letter : `${letter} (${header})`);

/** The header of the first column matched to a field ("" when none). */
const headerOf = (match: Match, f: FieldKey) => match.columns[match.fields.indexOf(f)]?.header ?? "";

/** The rows as they'd be written, before checking what's already in Caliber. */
export function draftRows(sheet: Sheet, match: Match, choices: ValueChoices, o: ImportOptions): RowPlan[] {
  const cols = new Map<FieldKey, number[]>();
  match.fields.forEach((f, i) => { if (f) cols.set(f, [...(cols.get(f) ?? []), i]); });
  const headers = match.columns.map((c) => c.header);
  const letters = match.columns.map((c) => c.letter);
  const mapped = [...cols.values()].flat();
  const orders = new Map<number, DateOrder>();
  for (const col of cols.get("received") ?? []) {
    const values: string[] = [];
    for (let r = match.headerIndex + 1; r < sheet.rows.length; r++) {
      const c = sheet.rows[r].cells[col];
      if (c && !c.date) values.push(c.v);
    }
    orders.set(col, dateOrder(values));
  }
  const statusHeader = headerOf(match, "status");
  const out: RowPlan[] = [];

  for (let r = match.headerIndex + 1; r < sheet.rows.length; r++) {
    const sr = sheet.rows[r];
    if (!mapped.some((c) => cellText(sr.cells[c]) !== "")) continue;
    const x = new RowReader(sr, cols, headers, letters);
    const plan: RowPlan = {
      row: sr.n, label: `Row ${sr.n}`, status: "ready", reason: null, column: null, warnings: x.warnings, send: null,
      serial: null, maker: null, model: null, sku: null, upc: null, name: null, ref: null,
      at: { serial: x.where("serial") || undefined, sku: x.where("sku") || undefined },
    };
    const skip = (reason: string) => { plan.status = "skip"; plan.reason = reason; out.push(plan); };

    // Repeated header rows (a printed export) and totals rows.
    const sameAsHeader = mapped.filter((c) => match.headerIndex >= 0 && cellText(sr.cells[c]).toLowerCase() === headers[c].toLowerCase()).length;
    if (sameAsHeader >= 2) { skip("A repeat of the header row."); continue; }
    const first = sr.cells.find((c) => cellText(c) !== "");
    if (first && TOTAL_ROW.test(cellText(first)) && !x.text(o.kind === "firearms" ? "serial" : "sku") && !x.text("upc")) {
      skip("A totals row."); continue;
    }

    if (o.kind === "stock") {
      stockRow(x, plan, choices, o, orders);
      if (plan.status === "skip") { out.push(plan); continue; }
    } else {
      // Already gone from the store: not brought forward.
      const gone = x.pairs("gone").find((p) => !notGone(p.value));
      if (gone) {
        const letter = x.letterOf("gone", gone.header);
        skip(`Already gone from the store (${gone.header}${letter ? ` in column ${letter}` : ""}: ${gone.value}).`);
        continue;
      }
      const status = x.text("status");
      if (status && (choices.status[valueKey(status)] ?? suggestPresence(status, statusHeader)) === "gone") {
        skip(`${x.header("status")} says "${status}".`); continue;
      }
      const kindText = x.text("kind");
      if (kindText) {
        const k = choices.kind[valueKey(kindText)] ?? suggestKind(kindText, "firearm");
        if (k !== "firearm") { skip(`Not a firearm (${kindText}). Import it with a stock list.`); continue; }
      }
      if (x.text("quantity", { optional: true })) {
        const q = x.parsed("quantity", parseWhole(x.cell("quantity"), 100_000));
        if (q === 0) { skip("Quantity 0: not in stock."); continue; }
        if (q !== null && q > 1) {
          x.fail("quantity", `This row says ${q} firearms. Put each firearm on its own row, with its serial number.`);
        }
      }
      firearmRow(x, plan, choices, o, orders);
    }
    if (x.problem) {
      plan.status = "problem";
      plan.reason = x.problem.reason;
      plan.column = x.problem.column;
      plan.send = null;
    }
    out.push(plan);
  }
  return out;
}

function dateOf(x: RowReader, orders: Map<number, DateOrder>, o: ImportOptions): string | null {
  const found = x.cells("received").find((c) => cellText(c.cell) !== "");
  if (!found) return null;
  return x.parsed("received", parseDate(found.cell, orders.get(found.col) ?? "mdy", o.today, o.date1904));
}

function money(x: RowReader, dollars: FieldKey, cents: FieldKey, label: string): number | null {
  const d = x.text(dollars, { optional: true, soft: label }) ? x.parsed(dollars, parseMoney(x.cell(dollars)), label) : null;
  if (d !== null) return d;
  return x.text(cents, { optional: true, soft: label }) ? x.parsed(cents, parseMoney(x.cell(cents), true), label) : null;
}

/** An optional UPC: one that can't be used is left blank, with a warning. */
const upcOf = (x: RowReader) => (x.text("upc", { optional: true, soft: "UPC" }) ? x.parsed("upc", parseUpc(x.cell("upc")), "UPC") : null);

function condition(x: RowReader, choices: ValueChoices, o: ImportOptions): "new" | "used" {
  const v = x.text("condition", { optional: true, soft: "Condition" });
  return v ? choices.condition[valueKey(v)] ?? suggestCondition(v, o.defaultCondition) : o.defaultCondition;
}

/** Where a firearm came from: name, address and license, from whichever columns the file has. */
function receivedFrom(x: RowReader): { name: string | null; address: string | null; license: string | null } {
  let name = x.text("from_name", { what: "name" }) ?? x.text("from_business", { optional: true, what: "name" });
  if (!name) {
    const parts = (["from_first", "from_middle", "from_last"] as FieldKey[]).map((f) => x.text(f, { optional: true })).filter(Boolean);
    name = parts.length ? parts.join(" ") : null;
  }
  let address = x.text("from_address", { optional: true, lines: true });
  if (!address) {
    const street = [x.text("from_street", { optional: true }), x.text("from_street2", { optional: true })].filter(Boolean).join(", ");
    let zip = x.text("from_zip", { optional: true });
    if (zip) {
      const fixed = fixZip(zip);
      if (fixed.fixed) x.warnings.push("Put back the leading 0 the spreadsheet dropped from the ZIP code.");
      zip = fixed.zip;
    }
    const town = [x.text("from_city", { optional: true }), [x.text("from_state", { optional: true }), zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    address = [street, town].filter(Boolean).join(", ") || null;
  }
  const lic = x.text("from_license", { optional: true });
  let license = lic ? licenseText(lic) : null;
  const either = x.text("from_address_or_license", { optional: true, lines: true });
  if (either) {
    const asLicense = onlyLicense(either);
    if (asLicense) license ??= asLicense;
    else address ??= either;
  }
  const combined = x.text("from_combined", { lines: true });
  if (combined) {
    const c = splitCombined(combined);
    name ??= c.name;
    address ??= c.address;
    license ??= c.license;
  }
  return { name, address, license };
}

function firearmRow(x: RowReader, plan: RowPlan, choices: ValueChoices, o: ImportOptions, orders: Map<number, DateOrder>) {
  const manufacturer = x.text("manufacturer", { what: "manufacturer" });
  const model = x.text("model", { what: "model" });
  const caliber = x.text("caliber", { what: "caliber" });
  const serial = x.parsed("serial", parseSerial(x.cell("serial")));
  const typeText = x.text("type", { what: "type" });
  const type = typeText ? choices.type[valueKey(typeText)] ?? suggestType(typeText) : null;
  const received = dateOf(x, orders, o);
  plan.serial = serial;
  plan.maker = manufacturer;
  plan.model = model;
  const itemName = x.text("name", { what: "name" });
  plan.label = [manufacturer, model].filter(Boolean).join(" ") || itemName || `Row ${plan.row}`;
  if (serial) plan.label += `, serial ${serial}`;
  if (x.problem) return;

  const send: SendRow = { row: plan.row };
  if (o.toBook) {
    const from = receivedFrom(x);
    plan.ref = broughtForward(o.source, x.pairs("ref"), o.fileName, plan.row);
    const r = checkEntry({
      manufacturer, importer: x.text("importer", { optional: true }), model, serial, type, caliber,
      acquired_on: received, acquired_from_name: from.name, acquired_from_address: from.address,
      acquired_from_license: from.license, brought_forward: plan.ref, note: x.text("book_note", { optional: true }),
    }, o.today, true);
    if ("error" in r) return x.fail(ENTRY_COLUMNS[r.field].find((f) => x.header(f)) ?? fieldLabel(r.field), r.error);
    send.entry = r.data;
  }
  if (o.toInventory) {
    const upc = upcOf(x);
    const sku = x.text("sku", { optional: true, soft: "SKU" });
    const brand = x.text("brand", { optional: true, soft: "Brand" }) ?? (manufacturer && manufacturer.length <= 80 ? manufacturer : null);
    const composed = [manufacturer, model, caliber].filter(Boolean).join(" ").slice(0, 160);
    plan.sku = sku;
    plan.upc = upc;
    if (x.problem) return;
    const r = checkItem({
      kind: "firearm", name: itemName ?? composed, brand, model, caliber, serial, sku, upc,
      condition: condition(x, choices, o), location: x.text("location", { optional: true, soft: "Location" }),
      cost_cents: money(x, "cost", "cost_cents", "Cost"), price_cents: money(x, "price", "price_cents", "Price"),
      received_on: received ?? o.today, notes: x.text("item_notes", { optional: true, lines: true, soft: "Notes" }),
    }, o.today);
    if (x.problem) return;
    if ("error" in r) return x.fail(ITEM_COLUMNS[r.field].find((f) => x.header(f)) ?? fieldLabel(r.field), r.error);
    send.item = { ...r.data, quantity: 1 };
    plan.name = r.data.name;
  }
  plan.send = send;
}

function stockRow(x: RowReader, plan: RowPlan, choices: ValueChoices, o: ImportOptions, orders: Map<number, DateOrder>) {
  const skip = (reason: string) => { plan.status = "skip"; plan.reason = reason; };
  const archived = x.text("archived", { optional: true });
  if (archived && isYes(archived)) return skip(`Marked ${x.header("archived")} in the file.`);
  const kindText = x.text("kind", { optional: true });
  const kind = kindText ? choices.kind[valueKey(kindText)] ?? suggestKind(kindText, o.defaultKind) : o.defaultKind;
  const brand = x.text("brand", { optional: true, what: "brand" });
  const model = x.text("model", { optional: true, what: "model" });
  const caliber = x.text("caliber", { optional: true, soft: "Caliber" });
  const name = x.text("name", { what: "name" }) ?? ([brand, model].filter(Boolean).join(" ") || null);
  plan.label = name ?? `Row ${plan.row}`;
  if (kind === "firearm") return skip("A firearm. Bring firearms in with a firearm list, so they're written in the bound book too.");
  const serial = x.text("serial", { optional: true, soft: "Serial number" }) ? x.parsed("serial", parseSerial(x.cell("serial")), "Serial number") : null;
  const upc = upcOf(x);
  const sku = x.text("sku", { optional: true, what: "SKU" });
  const quantity = x.text("quantity", { optional: true }) ? x.parsed("quantity", parseWhole(x.cell("quantity"), 100_000)) ?? 0 : 0;
  const reorder = x.text("reorder_point", { optional: true, soft: "Reorder point" })
    ? x.parsed("reorder_point", parseWhole(x.cell("reorder_point"), 100_000), "Reorder point") : null;
  const received = dateOf(x, orders, o);
  plan.name = name;
  plan.sku = sku;
  plan.upc = upc;
  plan.serial = serial;
  if (x.problem) return;
  const r = checkItem({
    kind, name, brand, model, caliber, serial, sku, upc, condition: condition(x, choices, o),
    location: x.text("location", { optional: true, soft: "Location" }), cost_cents: money(x, "cost", "cost_cents", "Cost"),
    price_cents: money(x, "price", "price_cents", "Price"), reorder_point: reorder, received_on: received ?? o.today,
    notes: x.text("item_notes", { optional: true, lines: true, soft: "Notes" }),
  }, o.today);
  if (x.problem) return;
  if ("error" in r) return x.fail(ITEM_COLUMNS[r.field].find((f) => x.header(f)) ?? fieldLabel(r.field), r.error);
  plan.send = { row: plan.row, item: { ...r.data, quantity } };
}

const FIELD_WORDS: Record<string, string> = {
  manufacturer: "Manufacturer", importer: "Importer", model: "Model", serial: "Serial number", type: "Type", caliber: "Caliber",
  acquired_on: "Date received", acquired_from_name: "Received from", acquired_from_address: "Address", acquired_from_license: "License number",
  brought_forward: "Where it's recorded now", note: "Note", name: "Item name", kind: "Kind", received_on: "Date received",
  cost_cents: "Cost", price_cents: "Price", reorder_point: "Reorder point", notes: "Notes", sku: "SKU", upc: "UPC",
  brand: "Brand", location: "Location", condition: "Condition",
};
const fieldLabel = (f: string) => FIELD_WORDS[f] ?? f;

// What's already in Caliber ------------------------------------------------------------------------

/** What to look up in Caliber for the rows that are ready. */
export function lookupKeys(rows: RowPlan[]) {
  const ready = rows.filter((r) => r.status === "ready");
  const uniq = (vals: (string | null)[]) => [...new Set(vals.filter((v): v is string => !!v))];
  return {
    serials: uniq(ready.map((r) => r.serial)),
    skus: uniq(ready.map((r) => r.sku)),
    upcs: uniq(ready.map((r) => r.upc)),
    names: uniq(ready.map((r) => (r.send?.item && r.send.item.kind !== "firearm" ? r.name : null))),
    refs: uniq(ready.map((r) => r.ref)),
  };
}

const up = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const low = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Lists by key, in order (one pass, so large files stay quick). */
function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const l = m.get(k);
    if (l) l.push(x); else m.set(k, [x]);
  }
  return m;
}

/** Checks the rows against each other and against what's in Caliber: skips, links and problems. */
export function finishPlan(drafts: RowPlan[], existing: Existing, o: ImportOptions): RowPlan[] {
  const rows = drafts.map((r) => ({ ...r, warnings: [...r.warnings], send: r.send ? { ...r.send } : null }));
  const problem = (r: RowPlan, reason: string, column: string) => { r.status = "problem"; r.reason = reason; r.column = column; r.send = null; };
  const skip = (r: RowPlan, reason: string) => { r.status = "skip"; r.reason = reason; r.send = null; };
  const ready = () => rows.filter((r) => r.status === "ready");
  return o.kind === "firearms" ? firearmsAgainst(rows, existing, o, ready, problem, skip) : stockAgainst(rows, existing, ready, problem, skip);
}

type Mark = (r: RowPlan, reason: string, column: string) => void;
type Skip = (r: RowPlan, reason: string) => void;

function firearmsAgainst(rows: RowPlan[], existing: Existing, o: ImportOptions, ready: () => RowPlan[], problem: Mark, skip: Skip): RowPlan[] {
  // The same firearm twice in the file.
  const seen = new Map<string, number>();
  for (const r of ready()) {
    if (!r.serial || isNoSerial(r.serial)) continue;
    const key = `${up(r.serial)}|${makerKey(r.maker ?? "")}`;
    const before = seen.get(key);
    if (before !== undefined) problem(r, `Same serial number and manufacturer as row ${before}. Each firearm goes in once: remove one of the rows.`, r.at?.serial ?? "Serial number");
    else seen.set(key, r.row);
  }
  // A SKU belongs to one item in Caliber. Firearm lists often give every gun of a model the same one.
  const skuRows = new Map<string, number>();
  for (const r of ready()) if (r.sku) skuRows.set(low(r.sku), (skuRows.get(low(r.sku)) ?? 0) + 1);
  const skuTaken = new Set(existing.items.filter((i) => i.sku).map((i) => low(i.sku)));
  for (const r of ready()) {
    const item = r.send?.item;
    if (!item?.sku || ((skuRows.get(low(item.sku)) ?? 0) < 2 && !skuTaken.has(low(item.sku)))) continue;
    const line = `SKU: ${item.sku}`;
    item.notes = item.notes ? `${line}\n${item.notes}`.slice(0, 2000) : line;
    r.warnings.push(`SKU ${item.sku} is on more than one item, so it's in the notes instead (a SKU belongs to one item in Caliber).`);
    item.sku = null;
    r.sku = null;
  }

  const linesBySerial = groupBy(existing.lines, (l) => up(l.serial));
  const linesByRef = groupBy(existing.lines.filter((l) => l.brought_forward), (l) => l.brought_forward!);
  const itemsBySerial = groupBy(existing.items.filter((i) => i.kind === "firearm" && i.serial), (i) => up(i.serial));
  const noSerialLines = existing.lines.filter((l) => isNoSerial(l.serial));

  for (const r of ready()) {
    const send = r.send!;
    const nsn = !r.serial || isNoSerial(r.serial);
    const sameSerial = nsn ? [] : linesBySerial.get(up(r.serial)) ?? [];
    let lines = sameSerial.filter((l) => !r.maker || sameMaker(l.manufacturer, r.maker));
    const byRef = r.ref ? (linesByRef.get(r.ref) ?? []).filter((l) => nsn || up(l.serial) === up(r.serial)) : [];
    for (const l of byRef) if (!lines.includes(l)) lines = [...lines, l];
    const otherMaker = sameSerial.filter((l) => !lines.includes(l));
    const items = nsn ? [] : (itemsBySerial.get(up(r.serial)) ?? []).filter((i) => !i.brand || !r.maker || sameMaker(i.brand, r.maker));

    if (o.toBook && lines.length === 0 && otherMaker.length > 0) {
      const l = otherMaker[0];
      problem(r, `Your bound book already has serial ${l.serial} on hand: line ${l.number}, ${l.manufacturer}. If that's this firearm, it's already in your book: remove this row. If it's a different firearm, log it by hand.`, r.at?.serial ?? "Serial number");
      continue;
    }
    if (lines.length > 1) {
      problem(r, `Your bound book has ${lines.length} lines on hand that match this firearm (lines ${lines.map((l) => l.number).join(", ")}). Check them before bringing it forward.`, r.at?.serial ?? "Serial number");
      continue;
    }
    if (items.length > 1) {
      problem(r, `Inventory has ${items.length} firearms with serial ${r.serial}. Check them before importing this row.`, r.at?.serial ?? "Serial number");
      continue;
    }
    const line = lines[0];
    const item = items[0];
    if (line && item) {
      if (line.item_id === item.id) { skip(r, `Already in your bound book (line ${line.number}) and inventory.`); continue; }
      if (line.item_id || item.open_line) { skip(r, `Already in your bound book (line ${line.number}) and inventory, tied to other records. Check line ${line.number}.`); continue; }
      if (o.toBook && o.toInventory) {
        r.send = { row: r.row, link_entry: line.id, link_item: item.id };
        r.warnings.push(`Already in your bound book (line ${line.number}) and inventory: they'll be tied together.`);
      } else {
        skip(r, `Already in your bound book (line ${line.number}) and inventory.`);
      }
      continue;
    }
    if (line) {
      if (!o.toInventory || line.item_id) { skip(r, `Already in your bound book (line ${line.number}).`); continue; }
      r.send = { row: r.row, item: send.item, link_entry: line.id };
      r.warnings.push(`Already in your bound book (line ${line.number}): the inventory item will be tied to it.`);
      continue;
    }
    if (item) {
      if (!o.toBook || item.open_line) { skip(r, `Already in inventory (${item.name}).`); continue; }
      r.send = { row: r.row, entry: send.entry, link_item: item.id };
      r.warnings.push(`Already in inventory (${item.name}): the bound book line will be tied to it.`);
      continue;
    }
    if (nsn && o.toBook && r.maker) {
      const similar = noSerialLines.find((l) => sameMaker(l.manufacturer, r.maker!) && low(l.model) === low(r.model));
      if (similar) r.warnings.push(`Your book already has a firearm with no serial number from this maker and model on hand (line ${similar.number}). Make sure this isn't the same one.`);
    }
  }
  return rows;
}

function stockAgainst(rows: RowPlan[], existing: Existing, ready: () => RowPlan[], problem: Mark, skip: Skip): RowPlan[] {
  const skus = new Map<string, number>();
  const upcs = new Map<string, number>();
  const names = new Map<string, number>();
  for (const r of ready()) {
    if (r.sku) {
      const before = skus.get(low(r.sku));
      if (before !== undefined) { problem(r, `Same SKU as row ${before}. A SKU belongs to one item: change one of them, or leave one blank.`, r.at?.sku ?? "SKU"); continue; }
      skus.set(low(r.sku), r.row);
    }
    if (r.upc) {
      const before = upcs.get(r.upc);
      if (before !== undefined) r.warnings.push(`Same UPC as row ${before}, so scanning it won't tell the two apart.`);
      else upcs.set(r.upc, r.row);
    }
    if (!r.sku && !r.upc && r.name) {
      const before = names.get(low(r.name));
      if (before !== undefined) r.warnings.push(`Same name as row ${before}, with no SKU or UPC to tell them apart.`);
      else names.set(low(r.name), r.row);
    }
  }
  const stock = existing.items.filter((i) => i.kind !== "firearm");
  const bySkus = groupBy(existing.items.filter((i) => i.sku), (i) => low(i.sku));
  const byUpcs = groupBy(stock.filter((i) => i.upc), (i) => i.upc!);
  const byNames = groupBy(stock, (i) => low(i.name));
  for (const r of ready()) {
    const bySku = r.sku ? bySkus.get(low(r.sku))?.[0] : undefined;
    if (bySku) { skip(r, `Already in inventory: ${bySku.name} (SKU ${bySku.sku}).`); continue; }
    const byUpc = r.upc ? byUpcs.get(r.upc)?.[0] : undefined;
    if (byUpc) { skip(r, `Already in inventory: ${byUpc.name} (UPC ${byUpc.upc}).`); continue; }
    const byName = r.name ? (byNames.get(low(r.name)) ?? []).find((i) => (!r.sku || !i.sku) && (!r.upc || !i.upc)) : undefined;
    if (byName) skip(r, `Already in inventory: ${byName.name}.`);
  }
  return rows;
}

// Totals and lists -------------------------------------------------------------------------------

export interface PlanSummary {
  ready: number;
  skipped: number;
  problems: number;
  lines: number;
  items: number;
  links: number;
  /** Reasons rows are left out, most common first. */
  skipReasons: { reason: string; rows: number[] }[];
  /** Warnings, grouped. */
  warnings: { text: string; rows: number[] }[];
}

/** Groups like reasons together: "Already in inventory: X" and "...: Y" count as one. */
/** The first rule that fits a reason gives the text it's grouped under. */
const GROUPS: [RegExp, string][] = [
  [/^Already in your bound book \(line \d+\) and inventory, tied to other records.*$/, "Already in your bound book and inventory, but tied to other records: check those lines."],
  [/^Already in your bound book \(line \d+\) and inventory: they'll be tied together\.$/, "Already in your bound book and inventory: they'll be tied together."],
  [/^Already in your bound book \(line \d+\): the inventory item will be tied to it\.$/, "Already in your bound book: the new inventory item will be tied to its line."],
  [/^Already in inventory \(.*\): the bound book line will be tied to it\.$/, "Already in inventory: the new bound book line will be tied to the item."],
  [/^Already in your bound book \(line \d+\)( and inventory)?\.$/, "Already in your bound book$1."],
  [/^Already in inventory(:| \().*$/, "Already in inventory."],
  [/^Already gone from the store.*$/, "Already gone from the store (a disposition in the file)."],
  [/^Not a firearm.*$/, "Not a firearm: import it with a stock list."],
  [/ says ".*"\.$/, " says it's gone."],
  [/^Same (UPC|name) as row \d+.*$/, "Same $1 as another row."],
  [/^SKU .* is on more than one item.*$/, "A SKU on more than one item: kept in the notes."],
  [/^Check UPC \d+ against the barcode: (.*)$/, "Check the UPC against the barcode: $1"],
  [/^Read the two-digit year in ".*" as (\d+)\.$/, "Two-digit years read as 19xx or 20xx (not after this year)."],
  [/^Read the spreadsheet date number .*$/, "Spreadsheet date numbers read as dates."],
];
const reasonGroup = (s: string) => {
  for (const [re, to] of GROUPS) if (re.test(s)) return s.replace(re, to);
  return s;
};

export function summarize(rows: RowPlan[]): PlanSummary {
  const group = (pick: (r: RowPlan) => string[]) => {
    const m = new Map<string, number[]>();
    for (const r of rows) {
      for (const t of pick(r)) {
        const list = m.get(t);
        if (list) list.push(r.row); else m.set(t, [r.row]);
      }
    }
    return [...m.entries()].map(([text, rws]) => ({ text, rows: rws })).sort((a, b) => b.rows.length - a.rows.length);
  };
  const ready = rows.filter((r) => r.status === "ready");
  return {
    ready: ready.length,
    skipped: rows.filter((r) => r.status === "skip").length,
    problems: rows.filter((r) => r.status === "problem").length,
    lines: ready.filter((r) => r.send?.entry).length,
    items: ready.filter((r) => r.send?.item).length,
    links: ready.filter((r) => r.send?.link_entry || r.send?.link_item).length,
    skipReasons: group((r) => (r.status === "skip" && r.reason ? [reasonGroup(r.reason)] : [])).map((g) => ({ reason: g.text, rows: g.rows })),
    warnings: group((r) => (r.status === "ready" ? [...new Set(r.warnings.map(reasonGroup))] : [])),
  };
}

/** "rows 4, 7, 9 and 12 more" */
export function rowList(rows: number[], max = 8): string {
  if (rows.length === 1) return `row ${rows[0]}`;
  const shown = rows.slice(0, max).join(", ");
  return rows.length > max ? `rows ${shown} and ${rows.length - max} more` : `rows ${shown.replace(/, (\d+)$/, " and $1")}`;
}

// Checking a row again on the server --------------------------------------------------------------

export interface SendContext { kind: ImportKind; toBook: boolean; toInventory: boolean; today: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ITEM_KEYS = ["kind", "name", "brand", "model", "caliber", "serial", "sku", "upc", "condition", "location", "cost_cents", "price_cents", "reorder_point", "received_on", "notes", "quantity"];
const ENTRY_KEYS = ["manufacturer", "importer", "model", "serial", "type", "caliber", "acquired_on", "acquired_from_name", "acquired_from_address", "acquired_from_license", "brought_forward", "note"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const scalar = (v: unknown) => v === null || v === undefined || typeof v === "string" || typeof v === "number";

/**
 * Checks a row the browser sent, by the same rules, and returns it cleaned: what the server
 * writes is what these checks pass, never the browser's copy as sent.
 */
export function checkSendRow(raw: unknown, c: SendContext): { row: SendRow } | { error: string } {
  if (!isObj(raw) || !Number.isInteger(raw.row) || (raw.row as number) < 1 || (raw.row as number) > 50_000) return { error: "A row is missing its number." };
  const row = raw.row as number;
  const bad = (msg: string) => ({ error: `Row ${row}: ${msg}` });
  const extra = Object.keys(raw).filter((k) => !["row", "item", "entry", "link_item", "link_entry"].includes(k));
  if (extra.length) return bad("unexpected data.");
  const out: SendRow = { row };
  for (const k of ["link_item", "link_entry"] as const) {
    if (raw[k] === undefined || raw[k] === null) continue;
    if (typeof raw[k] !== "string" || !UUID.test(raw[k] as string)) return bad("a link isn't valid.");
    out[k] = raw[k] as string;
  }
  if (raw.entry !== undefined && raw.entry !== null) {
    if (!c.toBook) return bad("this import doesn't write the bound book.");
    if (!isObj(raw.entry) || Object.entries(raw.entry).some(([k, v]) => !ENTRY_KEYS.includes(k) || !(v === null || v === undefined || typeof v === "string"))) {
      return bad("the bound book line isn't valid.");
    }
    if (out.link_entry) return bad("a row writes a line or links one, not both.");
    const r = checkEntry(raw.entry as Record<string, string | null>, c.today, true);
    if ("error" in r) return bad(r.error);
    out.entry = r.data;
  }
  if (raw.item !== undefined && raw.item !== null) {
    if (!c.toInventory) return bad("this import doesn't add to inventory.");
    if (!isObj(raw.item) || Object.entries(raw.item).some(([k, v]) => !ITEM_KEYS.includes(k) || !scalar(v))) return bad("the inventory item isn't valid.");
    if (out.link_item) return bad("a row adds an item or links one, not both.");
    const it = raw.item;
    const quantity = it.quantity ?? 0;
    if (!Number.isInteger(quantity) || (quantity as number) < 0 || (quantity as number) > 100_000) return bad("check the quantity.");
    if (typeof it.kind !== "string" || !ITEM_KINDS.includes(it.kind as ItemKind)) return bad("pick what kind of item this is.");
    if (c.kind === "firearms" && (it.kind !== "firearm" || quantity !== 1)) return bad("each firearm row is one firearm on hand.");
    if (c.kind === "stock" && it.kind === "firearm") return bad("firearms go in through a firearm list.");
    if (it.condition != null && it.condition !== "new" && it.condition !== "used") return bad("the condition is new or used.");
    if (it.received_on != null && !isDateString(it.received_on)) return bad("check the date received.");
    const r = checkItem(it as Parameters<typeof checkItem>[0], c.today);
    if ("error" in r) return bad(r.error);
    out.item = { ...r.data, quantity: quantity as number };
  }
  if (!out.item && !out.entry && !(out.link_item && out.link_entry)) return bad("nothing to import.");
  const same = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  if (c.kind === "firearms" && out.entry && out.item && same(out.entry.serial) !== same(out.item.serial)) return bad("the line and the item have different serial numbers.");
  return { row: out };
}
