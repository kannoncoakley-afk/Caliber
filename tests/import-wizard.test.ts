import { describe, expect, it } from "vitest";
import { describeActivity, ACTIVITY_FILTERS } from "@/lib/activity";
import { readSpreadsheet } from "@/lib/import/file";
import { requiredGroups, type FieldKey } from "@/lib/import/fields";
import { matchColumns, type Match } from "@/lib/import/match";
import { importDbError } from "@/lib/import/errors";
import {
  checkSendRow, draftRows, finishPlan, lookupKeys, noChoices, summarize,
  type Existing, type ImportOptions, type RowPlan, type SendRow,
} from "@/lib/import/plan";
import type { Sheet } from "@/lib/import/sheet";
import { guardPractice, isPracticeRow, templateCsv, templateName } from "@/lib/import/templates";
import {
  assignField, choose, downloadName, fieldOptions, fixListCsv, keyBatches, mergeExisting, missingGroups, reportCsv, restrictMatch,
  sendBatches, suggestedValue, valueFields, valueOptions, type Targets,
} from "@/lib/import/wizard";

const TODAY = "2026-12-09";
const BOTH: Targets = { kind: "firearms", toBook: true, toInventory: true };
const BOOK_ONLY: Targets = { kind: "firearms", toBook: true, toInventory: false };
const INV_ONLY: Targets = { kind: "firearms", toBook: false, toInventory: true };
const STOCK_T: Targets = { kind: "stock", toBook: false, toInventory: true };

const opts = (t: Targets, extra: Partial<ImportOptions> = {}): ImportOptions => ({
  ...t, source: t.toBook ? "Paper bound book" : "", fileName: "list.csv", today: TODAY, date1904: false,
  defaultKind: "accessory", defaultCondition: "new", ...extra,
});
const csvSheet = async (text: string, name = "list.csv") => (await readSpreadsheet(new TextEncoder().encode(text), name)).sheets[0];
const matchFor = (sheet: Sheet, t: Targets) => restrictMatch(matchColumns(sheet, { kind: t.kind, toBook: t.toBook, today: TODAY, date1904: false }), t);
const mapped = (m: Match) => Object.fromEntries(m.columns.map((c, i) => [c.header, m.fields[i]]));

/** The whole check, as the page runs it. */
function check(sheet: Sheet, t: Targets, existing: Existing = { lines: [], items: [] }, isDemo = false, extra: Partial<ImportOptions> = {}) {
  const o = opts(t, extra);
  const match = matchFor(sheet, t);
  const drafts = draftRows(sheet, match, noChoices(), o);
  const rows = guardPractice(finishPlan(drafts, existing, o), isDemo);
  return { match, drafts, rows, summary: summarize(rows) };
}

describe("which fields a column can go to", () => {
  const keys = (t: Targets) => fieldOptions(t).map((f) => f.key);

  it("offers bound book fields only when the firearms go in the book", () => {
    expect(keys(BOTH)).toEqual(expect.arrayContaining(["from_name", "ref", "book_note", "importer", "price", "sku"]));
    expect(keys(INV_ONLY)).not.toEqual(expect.arrayContaining(["from_name"]));
    expect(keys(INV_ONLY)).not.toContain("ref");
    expect(keys(INV_ONLY)).not.toContain("importer");
    expect(keys(INV_ONLY)).toEqual(expect.arrayContaining(["serial", "manufacturer", "model", "price", "sku", "gone", "status", "received"]));
  });

  it("offers inventory details only when the firearms go in inventory", () => {
    for (const k of ["price", "cost", "sku", "upc", "location", "condition", "item_notes", "brand"] as FieldKey[]) expect(keys(BOOK_ONLY)).not.toContain(k);
    expect(keys(BOOK_ONLY)).toEqual(expect.arrayContaining(["manufacturer", "serial", "from_name", "ref", "gone", "kind", "quantity", "name"]));
  });

  it("leaves a price column out of a bound-book-only import, and says so", async () => {
    const sheet = await csvSheet("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,License,Price\nGlock,19,ABC1,Pistol,9mm,1/2/2024,Acme,1-23-456-78-9A-12345,500\n");
    const m = matchFor(sheet, BOOK_ONLY);
    expect(mapped(m).Price).toBeNull();
    expect(m.notes.join(" ")).toMatch(/Column I \("Price"\) isn't used: it's for inventory/);
    expect(mapped(matchFor(sheet, BOTH)).Price).toBe("price");
  });

  it("moves a field that takes one column, and shares one that takes several", () => {
    expect(assignField(["serial", null, "model"], 1, "serial", BOTH)).toEqual([null, "serial", "model"]);
    expect(assignField(["ref", null], 1, "ref", BOTH)).toEqual(["ref", "ref"]);
    expect(assignField(["serial", "model"], 1, null, BOTH)).toEqual(["serial", null]);
  });

  it("lists what still needs a column", () => {
    const groups = requiredGroups("firearms", true);
    expect(missingGroups(groups, ["manufacturer", "model", "serial", "type", "caliber", "received", "from_name", null])).toEqual([
      "Received from (address or license number)",
    ]);
    expect(missingGroups(groups, ["manufacturer", "model", "serial", "type", "caliber", "received", "from_combined"])).toEqual([]);
    expect(missingGroups(requiredGroups("stock", false), ["brand"])).toEqual([]);
  });
});

describe("choosing what values mean", () => {
  it("asks about the columns this import uses", () => {
    const fields: (FieldKey | null)[] = ["type", "kind", "condition", "status"];
    expect(valueFields(BOTH, fields)).toEqual(["type", "kind", "condition", "status"]);
    expect(valueFields(BOOK_ONLY, fields)).toEqual(["type", "kind", "status"]);
    expect(valueFields(INV_ONLY, fields)).toEqual(["kind", "condition", "status"]);
    expect(valueFields(STOCK_T, ["kind", "condition"])).toEqual(["kind", "condition"]);
  });

  it("offers ATF's types, and the value as written when it isn't one", () => {
    const o = valueOptions("type", BOTH, "Semi-Auto Pistol");
    expect(o[0]).toEqual({ value: "Semi-Auto Pistol", label: "As written: Semi-Auto Pistol" });
    expect(o.map((x) => x.value)).toEqual(expect.arrayContaining(["Pistol", "Rifle", "Shotgun", "Receiver"]));
    expect(valueOptions("type", BOTH, "PISTOL").map((x) => x.value)).not.toContain("PISTOL");
    expect(valueOptions("type", BOTH, "x".repeat(41))[0].label).toMatch(/won't fit/);
  });

  it("suggests what the import would do anyway, and every suggestion is one of the choices", () => {
    const o = opts(BOTH);
    for (const v of ["PISTOL", "semi auto pistol", "SBR", "Lever Action Rifle", "Black powder", "Handgun"]) {
      const s = suggestedValue("type", v, o, "");
      expect(valueOptions("type", BOTH, v).map((x) => x.value)).toContain(s);
    }
    expect(suggestedValue("type", "semi auto pistol", o, "")).toBe("Pistol");
    expect(suggestedValue("kind", "Handgun Ammo", o, "")).toBe("ammunition");
    expect(suggestedValue("kind", "Mystery", o, "")).toBe("firearm");
    expect(suggestedValue("kind", "Mystery", opts(STOCK_T), "")).toBe("accessory");
    expect(suggestedValue("condition", "Pre-owned", o, "")).toBe("used");
    expect(suggestedValue("status", "SOLD", o, "Status")).toBe("gone");
    expect(suggestedValue("status", "In Stock", o, "Status")).toBe("here");
    for (const f of ["kind", "condition", "status"] as const) {
      expect(valueOptions(f, BOTH, "anything").map((x) => x.value)).toContain(suggestedValue(f, "anything", o, ""));
    }
  });

  it("keeps a choice for each value, however it's spaced or capitalized", () => {
    const c = choose(noChoices(), "type", "  Semi  Auto ", "Rifle");
    expect(c.type).toEqual({ "semi auto": "Rifle" });
    expect(choose(c, "status", "On Order", "gone").status).toEqual({ "on order": "gone" });
  });

  it("a choice changes how the rows are read", async () => {
    const sheet = await csvSheet("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,License\n"
      + "Glock,19,ABC1,Blaster,9mm,1/2/2024,Acme,1-23-456-78-9A-12345\n");
    const m = matchFor(sheet, BOTH);
    const o = opts(BOTH);
    expect(draftRows(sheet, m, noChoices(), o)[0].send?.entry?.type).toBe("Blaster");
    expect(draftRows(sheet, m, choose(noChoices(), "type", "blaster", "Pistol"), o)[0].send?.entry?.type).toBe("Pistol");
  });
});

describe("talking to the server in pieces", () => {
  it("splits lookups so no request is too big", () => {
    const serials = Array.from({ length: 12_001 }, (_, i) => `SN${i}`);
    const batches = keyBatches({ serials, skus: ["A"], upcs: [], names: [], refs: [] });
    expect(batches.length).toBe(3);
    expect(batches.every((b) => b.serials.length <= 5_000)).toBe(true);
    expect(batches.flatMap((b) => b.serials)).toEqual(serials);
    expect(batches.flatMap((b) => b.skus)).toEqual(["A"]);
    const refs = Array.from({ length: 4_000 }, (_, i) => `Paper bound book, page ${i}, line 1 ${"x".repeat(150)}`);
    const big = keyBatches({ serials: [], skus: [], upcs: [], names: [], refs });
    expect(big.length).toBeGreaterThan(1);
    expect(big.every((b) => JSON.stringify(b).length < 600_000)).toBe(true);
    expect(big.flatMap((b) => b.refs)).toEqual(refs);
    expect(keyBatches({ serials: [], skus: [], upcs: [], names: [], refs: [] })).toEqual([]);
    expect(keyBatches({ serials: ["x".repeat(900_000)], skus: [], upcs: [], names: [], refs: [] })).toHaveLength(1);
  });

  it("merges what the lookups found, each line and item once", () => {
    const line = { id: "l1", number: 2, serial: "A", manufacturer: "Glock", item_id: null };
    const merged = mergeExisting([
      { lines: [line], items: [] },
      { lines: [line, { ...line, id: "l0", number: 1 }], items: [{ id: "i1", kind: "optic", name: "Scope", brand: null, serial: null, sku: "S", upc: null, open_line: null }] },
    ]);
    expect(merged.lines.map((l) => l.id)).toEqual(["l0", "l1"]);
    expect(merged.items).toHaveLength(1);
  });

  it("sends rows in batches small enough for one request", () => {
    const rows: SendRow[] = Array.from({ length: 1_001 }, (_, i) => ({ row: i + 2, item: { kind: "part", name: `Part ${i}`, quantity: 1 } as SendRow["item"] }));
    const b = sendBatches(rows);
    expect(b.map((x) => x.length)).toEqual([250, 250, 250, 250, 1]);
    expect(b.flat()).toEqual(rows);
    const fat = rows.map((r) => ({ ...r, item: { ...r.item!, notes: "n".repeat(2_000) } }));
    expect(sendBatches(fat).every((x) => JSON.stringify(x).length <= 600_000 && x.length >= 1)).toBe(true);
    expect(sendBatches(rows, 10)[0]).toHaveLength(10);
    expect(sendBatches([])).toEqual([]);
  });
});

describe("downloads", () => {
  const rows = async () => {
    const sheet = await csvSheet("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,License,Date of disposition\n"
      + "Glock,19,ABC1,Pistol,9mm,1/2/2024,Acme,1-23-456-78-9A-12345,\n"
      + "Ruger,10/22,RUG1,Rifle,.22 LR,1/3/2024,,1-23-456-78-9A-12345,\n"
      + "Henry,Big Boy,HEN1,Rifle,.357,1/4/2024,Acme,1-23-456-78-9A-12345,2/1/2024\n"
      + "=cmd|' /C calc'!A0,X,XYZ1,Pistol,9mm,1/5/2024,Acme,1-23-456-78-9A-12345,\n");
    return { sheet, ...check(sheet, BOTH) };
  };

  it("the report says what happened to every row", async () => {
    const { rows: plan } = await rows();
    const csv = reportCsv(plan, { saved: new Map([[2, 41]]), refused: new Map([[5, "Row 5: not allowed."]]) });
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe('"Row","Result","Bound book line","Firearm or item","Details"');
    expect(lines[1]).toMatch(/^"2","Brought in","41","Glock 19, serial ABC1"/);
    expect(lines[2]).toMatch(/^"3","Needs fixing","","Ruger 10\/22, serial RUG1","G \(Received from\): Add who it came from/);
    expect(lines[3]).toMatch(/^"4","Left out","",.*Already gone from the store/);
    expect(lines[4]).toMatch(/^"5","Needs fixing","",.*Row 5: not allowed\./);
  });

  it("a row not sent because the import stopped says so", async () => {
    const { rows: plan } = await rows();
    const csv = reportCsv(plan, { saved: new Map(), refused: new Map() });
    expect(csv).toMatch(/"2","Not imported \(stopped before this row\)"/);
  });

  it("the rows to fix keep the file's columns, so they can be fixed and imported again", async () => {
    const { sheet, match, rows: plan } = await rows();
    const csv = fixListCsv(sheet, match, plan, new Map([[2, "Row 2: refused."]]));
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toMatch(/^"Row","Column","What to fix","Manufacturer","Model","Serial",/);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^"2","","Row 2: refused.","Glock","19","ABC1"/);
    expect(lines[2]).toMatch(/^"3","G \(Received from\)","Add who it came from[^"]*","Ruger"/);
    // A cell that starts like a formula can't run when the file is opened.
    expect(fixListCsv(sheet, match, plan.map((r) => (r.row === 5 ? { ...r, status: "problem" as const, reason: "x" } : r)))).toContain(`"'=cmd|`);
  });

  it("names downloads after the file", () => {
    expect(downloadName("Store Inventory (2).xlsx", "rows-to-fix", TODAY)).toBe("Store-Inventory-2-rows-to-fix-2026-12-09.csv");
    expect(downloadName("", "report", TODAY)).toBe("import-report-2026-12-09.csv");
  });
});

describe("templates and the practice file", () => {
  it("every heading in the blank templates is recognized", async () => {
    const guns = matchFor(await csvSheet(templateCsv("firearms", false)), BOTH);
    expect(mapped(guns)).toEqual({
      Manufacturer: "manufacturer", Importer: "importer", Model: "model", "Serial number": "serial", Type: "type",
      "Caliber or gauge": "caliber", "Date received": "received", "Received from": "from_name", Address: "from_address",
      "License number": "from_license", Page: "ref", Line: "ref", Condition: "condition", Cost: "cost", Price: "price",
      Location: "location", "Inventory notes": "item_notes",
    });
    const stock = matchFor(await csvSheet(templateCsv("stock", false)), STOCK_T);
    expect(mapped(stock)).toEqual({
      "Item name": "name", Kind: "kind", Brand: "brand", Model: "model", "Caliber or gauge": "caliber", SKU: "sku", UPC: "upc",
      Quantity: "quantity", Cost: "cost", Price: "price", "Reorder at": "reorder_point", Location: "location", Condition: "condition",
      Notes: "item_notes",
    });
    expect(templateName("firearms", false)).toBe("caliber-template-firearms.csv");
    expect(templateName("stock", true)).toBe("caliber-practice-stock.csv");
  });

  it("the firearm practice file imports in a demo store, with one row to fix", async () => {
    const { rows, summary } = check(await csvSheet(templateCsv("firearms", true), "caliber-practice-firearms.csv"), BOTH, undefined, true);
    expect(summary).toMatchObject({ ready: 5, problems: 1, skipped: 0, lines: 5, items: 5 });
    const glock = rows.find((r) => r.row === 2)!;
    expect(glock.send?.entry).toMatchObject({
      manufacturer: "Glock", model: "19 Gen5", serial: "PRACTICE-0001", type: "Pistol", caliber: "9mm", acquired_on: "2024-03-14",
      acquired_from_name: "Sample Distributors Inc", acquired_from_license: "1-23-456-78-9A-12345", brought_forward: "Paper bound book, Page 1, Line 1",
    });
    expect(glock.send?.item).toMatchObject({ kind: "firearm", serial: "PRACTICE-0001", cost_cents: 48900, price_cents: 57999, location: "Case 1", condition: "new", quantity: 1 });
    expect(rows.find((r) => r.row === 3)!.send?.entry?.acquired_from_address).toBe("123 Main St, Des Moines, IA 50309");
    expect(rows.find((r) => r.row === 7)).toMatchObject({ status: "problem", column: "H (Received from)" });
  });

  it("the stock practice file imports in a demo store", async () => {
    const { rows, summary } = check(await csvSheet(templateCsv("stock", true), "caliber-practice-stock.csv"), STOCK_T, undefined, true);
    expect(summary).toMatchObject({ ready: 5, problems: 0, items: 5 });
    expect(rows.map((r) => r.send?.item?.kind)).toEqual(["ammunition", "optic", "part", "accessory", "apparel"]);
    expect(rows[0].send?.item).toMatchObject({ name: "Federal 9mm 115gr FMJ, 50 rounds", quantity: 24, cost_cents: 1350, price_cents: 1899, reorder_point: 6, sku: "PRACTICE-A1" });
  });

  it("practice rows never go into a real store", async () => {
    const guns = check(await csvSheet(templateCsv("firearms", true)), BOTH);
    expect(guns.summary.ready).toBe(0);
    expect(guns.rows.every((r) => r.status === "problem" && /practice file/.test(r.reason ?? ""))).toBe(true);
    const stock = check(await csvSheet(templateCsv("stock", true)), STOCK_T);
    expect(stock.summary).toMatchObject({ ready: 0, problems: 5 });
    expect(stock.rows[0].column).toBe("SKU");
    expect(isPracticeRow({ serial: "practice-9", sku: null })).toBe(true);
    expect(isPracticeRow({ serial: "PR4CTICE", sku: "ABC" })).toBe(false);
  });
});

describe("what the database says, in plain words", () => {
  it("names the row", () => {
    expect(importDbError("row 12: the date received cannot be in the future", "P0001")).toEqual({ error: "Row 12: The date received cannot be in the future.", row: 12 });
    expect(importDbError("this import is finished: start a new one", "P0001")).toEqual({ error: "This import is finished: start a new one." });
  });

  it("explains the duplicates a unique rule refuses", () => {
    expect(importDbError('row 3: duplicate key value violates unique constraint "book_entries_on_hand_idx"', "23505", "book_entries_on_hand_idx").error)
      .toMatch(/^Row 3: A firearm with this serial number and manufacturer is already on hand/);
    expect(importDbError('row 4: duplicate key value violates unique constraint "inventory_items_sku_idx"', "23505", "inventory_items_sku_idx").error)
      .toMatch(/^Row 4: Another item in inventory already has this SKU/);
    expect(importDbError("row 5: x", "23505", "book_entries_item_on_hand_idx").error).toMatch(/already tied to a bound book line/);
  });

  it("names the field a check refuses", () => {
    expect(importDbError('row 6: new row for relation "inventory_items" violates check constraint "inventory_items_upc_check"', "23514", "inventory_items_upc_check").error)
      .toBe("Row 6: The UPC isn't something Caliber can take as written. Check it in the file.");
    expect(importDbError("row 7: x", "23514", "inventory_items_cost_cents_check").error).toMatch(/The cost isn't/);
    expect(importDbError("row 8: x", "23514", "book_acquired_from").error).toMatch(/received-from details/);
  });

  it("asks for the database update when it isn't in yet", () => {
    for (const code of ["PGRST202", "PGRST205", "42883", "42P01"]) expect(importDbError("x", code).error).toMatch(/Run database update 0007 first/);
  });

  it("says when to try again", () => {
    expect(importDbError("canceling statement due to statement timeout", "57014").error).toMatch(/took too long/);
    expect(importDbError("deadlock detected", "40P01").error).toMatch(/busy/);
    expect(importDbError(undefined, undefined).error).toMatch(/couldn't be reached/);
    expect(importDbError("something odd", "XX000").error).toBe("Caliber couldn't save this. Try again.");
  });
});

describe("the activity log", () => {
  const line = (action: string, detail: Record<string, unknown>) => describeActivity({ action, detail });

  it("describes imports", () => {
    expect(line("import.started", { number: 3, kind: "firearms", to_book: true, to_inventory: true, file: "guns.xlsx", rows: 120 }))
      .toEqual({ text: "Started import #3: firearms into the bound book and inventory from guns.xlsx (120 rows)", alert: false });
    expect(line("import.started", { number: 4, kind: "stock", file: "stock.csv", rows: 1 }).text).toBe("Started import #4: other stock into inventory from stock.csv (1 row)");
    expect(line("import.finished", { number: 3, lines: 118, items: 118, first_line: 1, last_line: 118, skipped: 2, problems: 1 }).text)
      .toBe("Import #3 finished: 118 bound book lines written (lines 1 to 118), 118 items added to inventory, 2 left out, 1 to fix in the file");
    expect(line("import.finished", { number: 5, lines: 0, items: 0 }).text).toBe("Import #5 finished: nothing added");
    expect(line("import.undone", { number: 4, archived: 30, kept: 2 })).toEqual({ text: "Undid import #4: 30 items archived, 2 kept (sold or changed since)", alert: true });
  });

  it("shows imports under inventory and the bound book", () => {
    expect(ACTIVITY_FILTERS.inventory.prefixes).toContain("import.");
    expect(ACTIVITY_FILTERS.book.prefixes).toContain("import.");
  });
});

describe("big files", () => {
  it("checks 50,000 rows in a few seconds", async () => {
    const header = "Manufacturer,Model,Serial number,Type,Caliber,Date received,Received from,License number,Page,Line,Price\n";
    const body = Array.from({ length: 50_000 }, (_, i) =>
      `Maker${i % 40},Model ${i % 300},SN${String(i).padStart(6, "0")},Pistol,9mm,${(i % 12) + 1}/${(i % 28) + 1}/2023,Acme Supply,1-23-456-78-9A-12345,${Math.floor(i / 25) + 1},${(i % 25) + 1},${(i % 900) + 100}.99`).join("\n");
    const started = Date.now();
    const sheet = await csvSheet(header + body);
    const o = opts(BOTH);
    const match = matchFor(sheet, BOTH);
    const drafts = draftRows(sheet, match, noChoices(), o);
    const keys = lookupKeys(drafts);
    // Re-importing the same file: everything is already here.
    const existing: Existing = {
      lines: drafts.map((r, i) => ({ id: `l${i}`, number: i + 1, serial: r.serial!, manufacturer: r.maker!, model: r.model!, item_id: `i${i}`, brought_forward: r.ref })),
      items: drafts.map((r, i) => ({ id: `i${i}`, kind: "firearm" as const, name: r.name!, brand: r.maker, serial: r.serial, sku: null, upc: null, open_line: i + 1 })),
    };
    const rows = finishPlan(drafts, existing, o);
    const s = summarize(rows);
    expect(keyBatches(keys).length).toBeGreaterThanOrEqual(10);
    expect(s.skipped).toBe(50_000);
    expect(s.skipReasons).toEqual([{ reason: "Already in your bound book and inventory.", rows: expect.any(Array) }]);
    expect(Date.now() - started).toBeLessThan(15_000);
    const fresh = summarize(finishPlan(drafts, { lines: [], items: [] }, o));
    expect(fresh).toMatchObject({ ready: 50_000, lines: 50_000, items: 50_000 });
    expect(sendBatches(fresh.ready ? drafts.map((r) => r.send!) : []).length).toBe(200);
  }, 60_000);

  it("the server's check passes every row the page sends", async () => {
    const sheet = await csvSheet(templateCsv("firearms", true));
    const { rows } = check(sheet, BOTH, undefined, true);
    for (const r of rows.filter((x: RowPlan) => x.status === "ready")) {
      const back = checkSendRow(JSON.parse(JSON.stringify(r.send)), { kind: "firearms", toBook: true, toInventory: true, today: TODAY });
      expect(back).toEqual({ row: r.send });
    }
  });
});
