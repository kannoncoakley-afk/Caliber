/**
 * The import page's working parts that aren't screens: which fields a column can go to, what
 * each value in a column can be read as, rows in batches for the server, and the report and
 * rows-to-fix downloads.
 */
import { FIREARM_TYPES } from "@/lib/book";
import { toCsv } from "@/lib/csv";
import { ITEM_KIND_LABEL, ITEM_KINDS } from "@/lib/inventory";
import type { ItemKind } from "@/lib/types";
import { fieldsFor, type FieldDef, type FieldKey, type ImportKind } from "@/lib/import/fields";
import { isBookOnly, type Match } from "@/lib/import/match";
import { valueKey, type Existing, type ImportOptions, type RowPlan, type SendRow, type ValueChoices } from "@/lib/import/plan";
import type { Sheet } from "@/lib/import/sheet";
import { cellText, suggestCondition, suggestKind, suggestPresence, suggestType, type Presence } from "@/lib/import/values";

/** Rows numbered past this can't be imported: the file is split instead. */
export const MAX_ROW_NUMBER = 50_000;

/** Inventory details a firearm list can carry, unused when the firearms go only in the bound book. */
const INVENTORY_ONLY = new Set<FieldKey>(["brand", "sku", "upc", "condition", "location", "cost", "price", "cost_cents", "price_cents", "item_notes"]);

export interface Targets { kind: ImportKind; toBook: boolean; toInventory: boolean }

/** The fields a column can go to, for what's being imported. */
export function fieldOptions(t: Targets): FieldDef[] {
  if (t.kind === "stock") return fieldsFor("stock");
  return fieldsFor("firearms").filter((f) => (t.toBook || !isBookOnly(f.key)) && (t.toInventory || !INVENTORY_ONLY.has(f.key)));
}

/** A match with only the fields this import uses: a price column means nothing to a bound-book-only import. */
export function restrictMatch(m: Match, t: Targets): Match {
  const ok = new Set(fieldOptions(t).map((f) => f.key));
  const notes = [...m.notes];
  const fields = m.fields.map((f, i) => {
    if (!f || ok.has(f)) return f;
    notes.push(`Column ${m.columns[i].letter} ("${m.columns[i].header}") isn't used: it's for inventory, and these firearms are going only in the bound book.`);
    return null;
  });
  return { ...m, fields, notes };
}

/** Puts a field on a column. A field that takes one column leaves the column it was on. */
export function assignField(fields: (FieldKey | null)[], col: number, field: FieldKey | null, t: Targets): (FieldKey | null)[] {
  const multi = fieldOptions(t).find((f) => f.key === field)?.multi ?? false;
  return fields.map((f, i) => (i === col ? field : field && !multi && f === field ? null : f));
}

/** The required fields with no column yet. */
export function missingGroups(groups: { label: string; any: FieldKey[] }[], fields: (FieldKey | null)[]): string[] {
  return groups.filter((g) => !g.any.some((k) => fields.includes(k))).map((g) => g.label);
}

// Values -------------------------------------------------------------------------------------

export type ValueField = keyof ValueChoices;

/** The columns whose different values are each matched to a choice, for this import. */
export function valueFields(t: Targets, fields: (FieldKey | null)[]): ValueField[] {
  const has = (f: FieldKey) => fields.includes(f);
  const out: ValueField[] = [];
  if (t.kind === "firearms" && t.toBook && has("type")) out.push("type");
  if (has("kind")) out.push("kind");
  if (t.toInventory && has("condition")) out.push("condition");
  if (t.kind === "firearms" && has("status")) out.push("status");
  return out;
}

export const VALUE_FIELD_TITLE: Record<ValueField, string> = {
  type: "Type", kind: "Kind of item", condition: "New or used", status: "Status",
};

export interface ValueOption { value: string; label: string }

const asWritten = (v: string) => v.replace(/\s+/g, " ").trim();

/** What a value in the column can be read as. */
export function valueOptions(field: ValueField, t: Targets, value: string): ValueOption[] {
  switch (field) {
    case "type": {
      const types = FIREARM_TYPES.map((x) => ({ value: x, label: x }));
      const own = asWritten(value);
      if (FIREARM_TYPES.some((x) => x.toLowerCase() === own.toLowerCase())) return types;
      const fits = own.length >= 2 && own.length <= 40;
      return [{ value: own, label: fits ? `As written: ${own}` : `As written: ${own} (won't fit: pick a type)` }, ...types];
    }
    case "kind":
      return ITEM_KINDS.map((k) => ({
        value: k,
        label: t.kind === "firearms"
          ? (k === "firearm" ? "Firearm: bring it in" : `${ITEM_KIND_LABEL[k]}: leave it out`)
          : (k === "firearm" ? "Firearm: leave it out (use a firearm list)" : ITEM_KIND_LABEL[k]),
      }));
    case "condition":
      return [{ value: "new", label: "New" }, { value: "used", label: "Used" }];
    case "status":
      return [{ value: "here", label: "On hand: bring it in" }, { value: "gone", label: "Gone: leave it out" }];
  }
}

/** What Caliber reads a value as when the person doesn't choose: the same as the import does. */
export function suggestedValue(field: ValueField, value: string, o: Pick<ImportOptions, "kind" | "defaultKind" | "defaultCondition">, statusHeader: string): string {
  switch (field) {
    case "type": {
      const s = suggestType(value);
      return FIREARM_TYPES.includes(s) ? s : asWritten(value);
    }
    case "kind": return suggestKind(value, o.kind === "firearms" ? "firearm" : o.defaultKind);
    case "condition": return suggestCondition(value, o.defaultCondition);
    case "status": return suggestPresence(value, statusHeader);
  }
}

/** Sets the person's choice for a value. */
export function choose(c: ValueChoices, field: ValueField, value: string, choice: string): ValueChoices {
  const k = valueKey(value);
  switch (field) {
    case "type": return { ...c, type: { ...c.type, [k]: choice } };
    case "kind": return { ...c, kind: { ...c.kind, [k]: choice as ItemKind } };
    case "condition": return { ...c, condition: { ...c.condition, [k]: choice as "new" | "used" } };
    case "status": return { ...c, status: { ...c.status, [k]: choice as Presence } };
  }
}

// Talking to the server ---------------------------------------------------------------------------

export interface LookupKeys { serials: string[]; skus: string[]; upcs: string[]; names: string[]; refs: string[] }

const KEY_KINDS = ["serials", "skus", "upcs", "names", "refs"] as const;

/** Lookup keys in batches: at most `maxEach` of each kind and about `maxBytes` of text in each. */
export function keyBatches(keys: LookupKeys, maxEach = 5_000, maxBytes = 500_000): LookupKeys[] {
  const out: LookupKeys[] = [];
  const empty = (): LookupKeys => ({ serials: [], skus: [], upcs: [], names: [], refs: [] });
  let cur = empty();
  let bytes = 0, n = 0;
  for (const kind of KEY_KINDS) {
    for (const v of keys[kind]) {
      const size = v.length * 3 + 4;
      if (n > 0 && (cur[kind].length >= maxEach || bytes + size > maxBytes)) {
        out.push(cur);
        cur = empty();
        bytes = 0;
        n = 0;
      }
      cur[kind].push(v);
      bytes += size;
      n++;
    }
  }
  if (n > 0) out.push(cur);
  return out;
}

/** What several lookups found, each line and item once. */
export function mergeExisting(parts: Existing[]): Existing {
  const lines = new Map<string, Existing["lines"][number]>();
  const items = new Map<string, Existing["items"][number]>();
  for (const p of parts) {
    for (const l of p.lines) lines.set(l.id, l);
    for (const i of p.items) items.set(i.id, i);
  }
  return { lines: [...lines.values()].sort((a, b) => a.number - b.number), items: [...items.values()] };
}

/** Rows in batches for the server: at most `maxRows` rows and about `maxBytes` of data each (a request holds 1 MB). */
export function sendBatches(rows: SendRow[], maxRows = 250, maxBytes = 600_000): SendRow[][] {
  const out: SendRow[][] = [];
  let cur: SendRow[] = [];
  let bytes = 0;
  for (const r of rows) {
    const size = JSON.stringify(r).length * 2;
    if (cur.length > 0 && (cur.length >= maxRows || bytes + size > maxBytes)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(r);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

// Downloads -------------------------------------------------------------------------------------

/** What happened to the rows that were sent. */
export interface SendOutcome {
  /** Rows saved, with the bound book line each wrote (if any). */
  saved: Map<number, number | null>;
  /** Rows Caliber refused while importing, and why (left out at the person's choice). */
  refused: Map<number, string>;
}

/** Every row of the file and what became of it: for the store's records and for checking. */
export function reportCsv(rows: RowPlan[], out: SendOutcome): string {
  const header = ["Row", "Result", "Bound book line", "Firearm or item", "Details"];
  const body = rows.map((r) => {
    if (out.refused.has(r.row)) return [r.row, "Needs fixing", "", r.label, out.refused.get(r.row)];
    if (r.status === "problem") return [r.row, "Needs fixing", "", r.label, `${r.column ? `${r.column}: ` : ""}${r.reason ?? ""}`];
    if (r.status === "skip") return [r.row, "Left out", "", r.label, r.reason ?? ""];
    if (!out.saved.has(r.row)) return [r.row, "Not imported (stopped before this row)", "", r.label, r.warnings.join(" ")];
    const s = r.send;
    const result = s?.entry || s?.item ? "Brought in" : "Tied together";
    const line = out.saved.get(r.row) ?? "";
    return [r.row, result, line, r.label, r.warnings.join(" ")];
  });
  return toCsv(header, body);
}

/** The rows that need fixing, as they are in the file, with what to fix first. */
export function fixListCsv(sheet: Sheet, match: Match, rows: RowPlan[], refused: Map<number, string> = new Map()): string {
  const byNumber = new Map(sheet.rows.map((r) => [r.n, r]));
  const header = ["Row", "Column", "What to fix", ...match.columns.map((c) => c.header)];
  const body = rows
    .filter((r) => r.status === "problem" || refused.has(r.row))
    .map((r) => {
      const cells = byNumber.get(r.row)?.cells ?? [];
      const why = refused.get(r.row) ?? r.reason ?? "";
      return [r.row, refused.has(r.row) ? "" : r.column ?? "", why, ...match.columns.map((c) => cellText(cells[c.index], true))];
    });
  return toCsv(header, body);
}

/** "inventory-2026-12-10.csv" from "Inventory.xlsx" */
export function downloadName(fileName: string, what: string, today: string): string {
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "import";
  return `${base}-${what}-${today}.csv`;
}
