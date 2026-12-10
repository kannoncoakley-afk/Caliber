/**
 * Finding the header row and matching columns to fields: by name first, then checked against
 * the values (a "Date" column whose values aren't dates isn't matched). A paper book's layout,
 * with receipt and disposition columns under group headings, is read the way it's laid out.
 */
import { knownMaker } from "@/lib/book";
import { fieldsFor, normHeader, type FieldKey, type ImportKind } from "@/lib/import/fields";
import { columnLetter, type Cell, type Sheet, type SheetRow } from "@/lib/import/sheet";
import { cellText, dateOrder, isScientific, isSheetError, parseDate, parseMoney, parseUpc, parseWhole } from "@/lib/import/values";

export interface Column {
  index: number;
  letter: string;
  /** The header as written ("Column C" when there's no header row). */
  header: string;
  /** A few values from the top of the column. */
  samples: string[];
}

export interface Match {
  /** Position in sheet.rows of the header row, or -1 when the sheet has none. */
  headerIndex: number;
  columns: Column[];
  /** The field each column fills (by column index), or null. */
  fields: (FieldKey | null)[];
  /** Columns left unmatched on purpose, and why. */
  notes: string[];
}

/** Single words distinctive enough to find inside a longer column name ("Firearm Serial (as marked)"). */
const DISTINCT = new Set([
  "serial", "manufacturer", "importer", "model", "caliber", "calibre", "gauge", "qty", "quantity", "sku", "upc", "ean", "gtin",
  "barcode", "cost", "price", "retail", "msrp", "ffl", "mfr", "mfg", "condition", "location", "disposition", "reorder", "zip",
  "make", "maker", "brand",
]);

/** Fields on the "received" side, which a disposition column of the same name mirrors. */
const RECEIVE_SIDE = new Set<FieldKey>([
  "received", "from_name", "from_business", "from_first", "from_middle", "from_last", "from_address", "from_street",
  "from_street2", "from_city", "from_state", "from_zip", "from_license", "from_address_or_license", "from_combined",
]);

/** Fields only a bound book import uses. */
const BOOK_ONLY = new Set<FieldKey>([...RECEIVE_SIDE, "ref", "book_note", "importer"].filter((k) => k !== "received") as FieldKey[]);
export const isBookOnly = (k: FieldKey) => BOOK_ONLY.has(k);

const contains = (hay: string[], needle: string[]) => {
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, j) => hay[i + j] === w)) return true;
  return false;
};

interface Candidate { field: FieldKey; score: number }

/** Scores at or above this are exact name matches (the earlier a name in a field's list, the higher); below are words found inside a longer name. */
const EXACT = 20_000;
const isExact = (c: Candidate) => c.score > EXACT - 1_000;

/** Fields a column name could mean, best first. */
export function candidates(header: string, kind: ImportKind, toBook: boolean): Candidate[] {
  const h = normHeader(header);
  if (!h) return [];
  const words = h.split(" ");
  const out: Candidate[] = [];
  for (const f of fieldsFor(kind)) {
    if (!toBook && BOOK_ONLY.has(f.key)) continue;
    if (toBook && f.key === "item_notes" && fieldsFor(kind).some((g) => g.key === "book_note")) {
      // On a bound book import, a plain "Notes" column is the line's note.
      if (["notes", "note", "comment", "comments", "remarks", "memo"].includes(h)) continue;
    }
    let best = 0;
    f.names.forEach((name, i) => {
      const n = normHeader(name);
      if (n === h) best = Math.max(best, EXACT - i);
      else {
        const nw = n.split(" ");
        if ((nw.length > 1 || DISTINCT.has(n)) && contains(words, nw)) best = Math.max(best, 1_000 + nw.length * 100 + n.length);
      }
    });
    if (best) out.push({ field: f.key, score: best });
  }
  return out.sort((a, b) => b.score - a.score);
}

const isTextish = (c: Cell | undefined) => !!c && c.n === undefined && !c.date && !/^[\d\s$.,/:-]+$/.test(c.v);

/** The header row: among the first rows, the one whose cells match the most field names. -1 when none looks like one. */
export function findHeaderRow(rows: SheetRow[], kind: ImportKind): number {
  let best = -1, bestScore = 0;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const score = rows[i].cells.filter((c) => isTextish(c) && candidates(cellText(c), kind, true).length > 0).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  if (bestScore >= 2) return best;
  const first = rows[0];
  const cells = first?.cells.filter(Boolean) ?? [];
  return cells.length >= 2 && cells.every(isTextish) ? 0 : -1;
}

/** What the row above the header says over each column ("Receipt", "Disposition"), carried right across merged cells. */
function groupLabels(rows: SheetRow[], headerIndex: number, width: number): string[] {
  const above = headerIndex > 0 ? rows[headerIndex - 1] : undefined;
  const out: string[] = Array(width).fill("");
  if (!above || above.n !== rows[headerIndex].n - 1) return out;
  const filled = above.cells.filter(Boolean).length;
  if (filled === 0 || filled >= rows[headerIndex].cells.filter(Boolean).length) return out;
  let current = "";
  for (let i = 0; i < width; i++) {
    const t = cellText(above.cells[i]);
    if (t) current = t;
    out[i] = current;
  }
  return out;
}

const groupSide = (label: string): "receive" | "dispose" | null =>
  /\b(dispos|sold|sale|transfer(red)? to|shipped)/i.test(label) ? "dispose"
  : /\b(receipt|received|acquisition|acquired|purchase)/i.test(label) ? "receive" : null;

/** Values from a column, skipping blanks, from the rows after the header. */
export function columnValues(rows: SheetRow[], headerIndex: number, col: number, limit = Infinity): Cell[] {
  const out: Cell[] = [];
  for (let r = headerIndex + 1; r < rows.length && out.length < limit; r++) {
    const c = rows[r].cells[col];
    if (c && cellText(c) !== "") out.push(c);
  }
  return out;
}

/** The share of a column's values that read as this field (1 when there are none to check). */
export function fitShare(field: FieldKey, cells: Cell[], today: string, date1904: boolean): number {
  // Spreadsheet errors (#REF!) and long numbers Excel wrote as 1.23E+11 say nothing about what the column holds.
  const values = cells.filter((c) => !isSheetError(cellText(c)) && !(field === "upc" && isScientific(cellText(c))));
  if (values.length === 0) return 1;
  const order = dateOrder(values.map((c) => c.v));
  const ok = values.filter((c) => {
    switch (field) {
      case "received": { const r = parseDate(c, order, today, date1904); return !!r && "value" in r; }
      case "cost": case "price": { const r = parseMoney(c); return !!r && "value" in r; }
      case "cost_cents": case "price_cents": { const r = parseMoney(c, true); return !!r && "value" in r; }
      case "quantity": case "reorder_point": { const r = parseWhole(c, 100_000); return !!r && "value" in r; }
      case "upc": { const r = parseUpc(c); return !!r && "value" in r; }
      default: return true;
    }
  }).length;
  return ok / values.length;
}

const FIT_WORDS: Partial<Record<FieldKey, string>> = {
  received: "dates", cost: "dollar amounts", price: "dollar amounts", cost_cents: "amounts in cents", price_cents: "amounts in cents",
  quantity: "whole numbers", reorder_point: "whole numbers", upc: "UPCs",
};

export interface MatchOptions { kind: ImportKind; toBook: boolean; today: string; date1904: boolean }

/** Columns of a sheet, and the field each one most likely holds. */
export function matchColumns(sheet: Sheet, o: MatchOptions, headerIndex = findHeaderRow(sheet.rows, o.kind)): Match {
  const rows = sheet.rows;
  let width = 0;
  for (const r of rows) width = Math.max(width, r.cells.length);
  width = Math.min(width, 300);
  const header = headerIndex >= 0 ? rows[headerIndex] : undefined;
  const columns: Column[] = [];
  for (let i = 0; i < width; i++) {
    const samples = columnValues(rows, headerIndex, i, 3).map((c) => cellText(c));
    const head = cellText(header?.cells[i]);
    columns.push({ index: i, letter: columnLetter(i), header: head || `Column ${columnLetter(i)}`, samples });
  }
  const fields: (FieldKey | null)[] = Array(width).fill(null);
  const notes: string[] = [];
  if (!header) return { headerIndex, columns, fields, notes };

  const groups = groupLabels(rows, headerIndex, width);
  const offered = new Set(fieldsFor(o.kind).map((f) => f.key));
  const multi = new Set(fieldsFor(o.kind).filter((f) => f.multi).map((f) => f.key));
  const all: { col: number; field: FieldKey; score: number }[] = [];
  const best: (FieldKey | null)[] = Array(width).fill(null);
  const lists: Candidate[][] = Array(width);
  for (let i = 0; i < width; i++) {
    const text = cellText(header.cells[i]);
    if (!text) continue;
    let list = candidates(text, o.kind, o.toBook);
    if (groupSide(groups[i]) === "dispose" && offered.has("gone")) {
      list = list.map((c) => (RECEIVE_SIDE.has(c.field) ? { ...c, field: "gone" as FieldKey } : c));
    }
    // A name with words for two fields and no exact match ("Make/Model", "UPC/SKU") is left for the person to choose.
    if (list.length > 1 && !isExact(list[0]) && new Set(list.map((c) => c.field)).size > 1) continue;
    best[i] = list[0]?.field ?? null;
    lists[i] = list;
  }
  // A second "Date", "Name" or "Address" to the right of the receipt's is the disposition's
  // (a paper book's layout, with or without the group headings above).
  if (offered.has("gone")) {
    const seen = new Set<FieldKey>();
    for (let i = 0; i < width; i++) {
      const f = best[i];
      if (!f || !RECEIVE_SIDE.has(f)) continue;
      if (seen.has(f)) lists[i] = [{ field: "gone", score: lists[i][0].score }];
      seen.add(f);
    }
  }
  for (let i = 0; i < width; i++) for (const c of lists[i] ?? []) all.push({ col: i, ...c });
  all.sort((a, b) => b.score - a.score || a.col - b.col);
  const taken = new Set<FieldKey>();
  for (const c of all) {
    if (fields[c.col] || (taken.has(c.field) && !multi.has(c.field))) continue;
    fields[c.col] = c.field;
    taken.add(c.field);
  }
  // On a firearm list, a column called just "Name" is who each came from (on a bound book
  // import), unless it holds firearm names ("Glock 19 Gen5"), which name the inventory item.
  if (o.kind === "firearms") {
    for (let i = 0; i < width; i++) {
      if ((fields[i] !== "name" && fields[i] !== "from_name") || normHeader(cellText(header.cells[i])) !== "name") continue;
      const values = columnValues(rows, headerIndex, i, 50).map((c) => cellText(c));
      const firearmNames = values.length > 0 && values.filter((v) => knownMaker(v)).length >= values.length / 2;
      const want: FieldKey = firearmNames || !o.toBook ? "name" : "from_name";
      if (fields[i] !== want && !fields.includes(want)) fields[i] = want;
    }
  }
  // Check the matches against the values.
  for (let i = 0; i < width; i++) {
    const f = fields[i];
    if (!f || !FIT_WORDS[f]) continue;
    const share = fitShare(f, columnValues(rows, headerIndex, i, 60), o.today, o.date1904);
    if (share < 0.5) {
      notes.push(`Column ${columnLetter(i)} ("${columns[i].header}") wasn't matched: most of its values aren't ${FIT_WORDS[f]}.`);
      fields[i] = null;
    }
  }
  return { headerIndex, columns, fields, notes };
}
