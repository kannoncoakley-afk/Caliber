import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BOOK_CSV_HEADER, sameMaker } from "@/lib/book";
import { readSpreadsheet } from "@/lib/import/file";
import { normHeader, requiredGroups, type FieldKey } from "@/lib/import/fields";
import { candidates, findHeaderRow, matchColumns, type Match } from "@/lib/import/match";
import {
  broughtForward, checkSendRow, distinctValues, draftRows, finishPlan, lookupKeys, noChoices, rowList, splitCombined, summarize,
  type Existing, type ImportOptions, type RowPlan, type ValueChoices,
} from "@/lib/import/plan";
import type { Sheet } from "@/lib/import/sheet";

const TODAY = "2026-12-09";
const sheetOf = (rows: string[][]): Sheet => ({
  name: "Sheet1", hidden: false,
  rows: rows.map((r, i) => ({ n: i + 1, cells: r.map((v) => (v === "" ? undefined : { v })) })).filter((r) => r.cells.some(Boolean)),
});
const csv = async (text: string) => (await readSpreadsheet(new TextEncoder().encode(text), "guns.csv")).sheets[0];

const FIREARMS: ImportOptions = {
  kind: "firearms", toBook: true, toInventory: true, source: "Paper bound book", fileName: "guns.csv", today: TODAY,
  date1904: false, defaultKind: "other", defaultCondition: "new",
};
const STOCK: ImportOptions = { ...FIREARMS, kind: "stock", toBook: false, toInventory: true, source: "", fileName: "stock.csv", defaultKind: "accessory" };

const mapped = (m: Match) => Object.fromEntries(m.columns.map((c, i) => [c.header, m.fields[i]]));
const none: Existing = { lines: [], items: [] };

function plan(sheet: Sheet, o: ImportOptions, existing: Existing = none, choices: ValueChoices = noChoices()) {
  const match = matchColumns(sheet, { kind: o.kind, toBook: o.toBook, today: o.today, date1904: o.date1904 });
  const drafts = draftRows(sheet, match, choices, o);
  return { match, drafts, rows: finishPlan(drafts, existing, o) };
}
const byRow = (rows: RowPlan[], n: number) => rows.find((r) => r.row === n)!;

describe("column names", () => {
  it("boils names down", () => {
    expect(normHeader("Serial #")).toBe("serial number");
    expect(normHeader("serial_no.")).toBe("serial number");
    expect(normHeader("AcquireFFLNumber")).toBe("acquire ffl number");
    expect(normHeader("Mfr/Importer")).toBe("mfr importer");
    expect(normHeader("A&D Line No")).toBe("a and d line number");
    expect(normHeader("  S/N ")).toBe("s n");
  });

  it("matches names exactly first, then distinctive words inside longer names", () => {
    expect(candidates("Serial Number", "firearms", true)[0].field).toBe("serial");
    expect(candidates("Firearm serial (as marked)", "firearms", true)[0].field).toBe("serial");
    expect(candidates("Date of Disposition", "firearms", true)[0].field).toBe("gone");
    expect(candidates("Notes", "firearms", true)[0].field).toBe("book_note");
    expect(candidates("Notes", "firearms", false)[0].field).toBe("item_notes");
    expect(candidates("Received From", "firearms", false)).toEqual([]);
    expect(candidates("Manufacturer", "stock", false)[0].field).toBe("brand");
    expect(candidates("Type", "stock", false)[0].field).toBe("kind");
    expect(candidates("Type", "firearms", true)[0].field).toBe("type");
    expect(candidates("Date of birth", "firearms", true)).toEqual([]);
  });
});

describe("matching columns", () => {
  it("finds the header row under a title, and matches an Excel workbook's columns", async () => {
    const book = await readSpreadsheet(new Uint8Array(readFileSync(new URL("./fixtures/import/openpyxl.xlsx", import.meta.url))), "guns.xlsx");
    const m = matchColumns(book.sheets[0], { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(m.headerIndex).toBe(1);
    expect(mapped(m)).toEqual({
      Manufacturer: "manufacturer", Model: "model", "Serial #": "serial", Type: "type", Caliber: "caliber", "Date Received": "received",
      "Received From": "from_name", Address: "from_address", "FFL #": "from_license", Page: "ref", Line: "ref", UPC: "upc",
      Cost: "cost", Price: "price", Notes: "book_note", "Disposition Date": "gone",
    });
  });

  it("reads a paper book's layout: receipt and disposition columns under group headings", () => {
    const head = ["Manufacturer and/or importer", "Model", "Serial no.", "Type", "Caliber or gauge", "Date", "Name", "Address or license no.", "Date", "Name", "Address or license no.", "Form 4473 no."];
    const group = ["Description of firearm", "", "", "", "", "Receipt", "", "", "Disposition", "", "", ""];
    const want = {
      0: "manufacturer", 1: "model", 2: "serial", 3: "type", 4: "caliber", 5: "received", 6: "from_name", 7: "from_address_or_license",
      8: "gone", 9: "gone", 10: "gone", 11: "gone",
    };
    for (const rows of [[group, head], [head]]) {
      const m = matchColumns(sheetOf([...rows, ["Glock", "19", "A1", "Pistol", "9mm", "1/2/2024", "Sports South", "1-23-456-78-9A-12345", "", "", "", ""]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
      expect(Object.fromEntries(m.fields.map((f, i) => [i, f]))).toEqual(want);
    }
  });

  it("matches every column of Caliber's own bound book download", () => {
    const m = matchColumns(sheetOf([BOOK_CSV_HEADER, ["1", "Glock", "", "19", "A1", "Pistol", "9mm", "2024-01-02", "Sports South", "", "1-23-456-78-9A-12345"]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(mapped(m)).toEqual({
      Line: "ref", Manufacturer: "manufacturer", Importer: "importer", Model: "model", "Serial number": "serial", Type: "type",
      "Caliber or gauge": "caliber", "Date received": "received", "Received from": "from_name", "Received from address": "from_address",
      "Received from license number": "from_license", "Date of disposition": "gone", Disposition: "gone", "Disposed to": "gone",
      "Disposed to address": "gone", "Disposed to license number": "gone", "Form 4473 number": "gone", "Brought forward from": "ref",
      Note: "book_note", "Written at": null, "Disposition written at": "gone", Corrected: null,
    });
  });

  it("matches every column of Caliber's own inventory download, cents included", () => {
    const head = ["name", "kind", "brand", "model", "caliber", "condition", "sku", "upc", "serial", "location", "quantity", "cost_cents", "price_cents", "reorder_point", "received_on", "archived", "notes"];
    const m = matchColumns(sheetOf([head, ["Holster", "accessory", "", "", "", "new", "H1", "", "", "", "3", "1999", "2999", "", "2024-01-02", "false", ""]]), { kind: "stock", toBook: false, today: TODAY, date1904: false });
    expect(m.fields).toEqual(["name", "kind", "brand", "model", "caliber", "condition", "sku", "upc", "serial", "location", "quantity", "cost_cents", "price_cents", "reorder_point", "received", "archived", "item_notes"]);
  });

  it("matches another program's export names", () => {
    const head = ["Manufacturer", "Importer", "Model", "Serial", "Caliber", "Type", "AcquireDate", "AcquireType", "AcquireFFLNumber", "LicenseName", "ExternalId", "Note", "SKU", "UPC", "Cost", "Price", "Location"];
    const m = matchColumns(sheetOf([head, ["Glock", "", "19", "A1", "9mm", "Pistol", "01/02/2024", "Purchase", "1-23-456-78-9A-12345", "Sports South", "88", "", "G19", "764503037108", "400", "550", "Case 1"]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(mapped(m)).toMatchObject({
      AcquireDate: "received", AcquireType: null, AcquireFFLNumber: "from_license", LicenseName: "from_business", ExternalId: "ref", Note: "book_note",
      SKU: "sku", UPC: "upc", Cost: "cost", Price: "price", Location: "location",
    });
    expect(requiredGroups("firearms", true).every((g) => g.any.some((f) => m.fields.includes(f)))).toBe(true);
  });

  it("leaves a column unmatched when its values don't fit, or its name could mean two things", () => {
    const m = matchColumns(sheetOf([["Serial", "Date", "Make/Model", "Cost"], ["A1", "pending", "Glock 19", "call"], ["A2", "n/a", "Ruger 10/22", "ask"]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(m.fields).toEqual(["serial", null, null, null]);
    expect(m.notes).toEqual([
      'Column B ("Date") wasn\'t matched: most of its values aren\'t dates.',
      'Column D ("Cost") wasn\'t matched: most of its values aren\'t dollar amounts.',
    ]);
  });

  it("reads a firearm list's \"Name\" column by what's in it", () => {
    const people = matchColumns(sheetOf([["Name", "Serial"], ["John Smith", "A1"], ["Sports South", "A2"]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(people.fields).toEqual(["from_name", "serial"]);
    const guns = matchColumns(sheetOf([["Name", "Serial"], ["Glock 19 Gen5", "A1"], ["S&W M&P9", "A2"]]), { kind: "firearms", toBook: true, today: TODAY, date1904: false });
    expect(guns.fields).toEqual(["name", "serial"]);
  });

  it("works with no header row", () => {
    expect(findHeaderRow(sheetOf([["A1", "12.50"], ["A2", "13"]]).rows, "stock")).toBe(-1);
    const m = matchColumns(sheetOf([["A1", "12.50"]]), { kind: "stock", toBook: false, today: TODAY, date1904: false });
    expect(m.columns.map((c) => c.header)).toEqual(["Column A", "Column B"]);
    expect(m.fields).toEqual([null, null]);
  });
});

describe("bringing firearms forward", () => {
  const HEAD = "Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,Address or license,Page,Line,Qty,Disposition date,Status,UPC,Cost,SKU,Notes\n";

  it("writes each firearm on hand as a line and an item, with where it was in the old book", async () => {
    const { rows } = plan(await csv(HEAD
      + "Glock,19,BXYZ123,PISTOL,9mm,07/15/2023,Sports South,1-23-456-78-9a-12345,12,7,1,,In stock,764503037108,412.50,,Trade-in\n"), FIREARMS);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ row: 2, status: "ready", label: "Glock 19, serial BXYZ123", warnings: [] });
    expect(rows[0].send).toEqual({
      row: 2,
      entry: {
        manufacturer: "Glock", importer: null, model: "19", serial: "BXYZ123", type: "Pistol", caliber: "9mm", acquired_on: "2023-07-15",
        acquired_from_name: "Sports South", acquired_from_address: null, acquired_from_license: "1-23-456-78-9A-12345",
        brought_forward: "Paper bound book, Page 12, Line 7", note: "Trade-in",
      },
      item: {
        kind: "firearm", name: "Glock 19 9mm", brand: "Glock", model: "19", caliber: "9mm", serial: "BXYZ123", sku: null, upc: "764503037108",
        condition: "new", location: null, cost_cents: 41250, price_cents: null, reorder_point: null, received_on: "2023-07-15", notes: null, quantity: 1,
      },
    });
  });

  it("leaves out firearms already gone, and the totals and header rows of a printed export", async () => {
    const { rows } = plan(await csv(HEAD
      + "Glock,19,A1,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,1,1,3/4/2024,,,,,\n"
      + "Glock,19,A2,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,2,1,N/A,,,,,\n"
      + "Glock,19,A3,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,3,1,,Sold,,,,\n"
      + "Glock,19,A4,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,4,0,,,,,,\n"
      + HEAD
      + "Total,,,,,,,,,,3,,,,,,\n"), FIREARMS);
    expect(rows.map((r) => [r.row, r.status, r.reason])).toEqual([
      [2, "skip", "Already gone from the store (Disposition date in column L: 3/4/2024)."],
      [3, "ready", null],
      [4, "skip", 'Status says "Sold".'],
      [5, "skip", "Quantity 0: not in stock."],
      [6, "skip", "A repeat of the header row."],
      [7, "skip", "A totals row."],
    ]);
  });

  it("names the row and column of each problem, in the bound book's words", async () => {
    const { rows } = plan(await csv(HEAD
      + "Glock,19,B1,Pistol,9mm,1/2/2027,Sports South,1-23-456-78-9A-12345,1,1,1,,,,,,\n"
      + "Glock,,B2,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,2,1,,,,,,\n"
      + "Glock,19,B3,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,3,2,,,,,,\n"
      + "Glock,19,B4,Pistol,9mm,1/2/2023,Sports South,,1,4,1,,,,,,\n"
      + "Glock,19,B5,Pistol,9mm,2/30/2023,Sports South,1-23-456-78-9A-12345,1,5,1,,,,,,\n"
      + "Glock,19,B6,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,6,1,,,7.64503E+11,,,\n"
      + "Glock,19,B7,Pistol,9mm,1/2/2023,Sports South,1-23-456-78-9A-12345,1,7,1,,,,#REF!,,\n"), FIREARMS);
    expect(rows.map((r) => [r.row, r.status, r.column, r.reason])).toEqual([
      [2, "problem", "F (Date received)", "The date received can't be in the future."],
      [3, "problem", "B (Model)", "Add the model. If it has none, write None."],
      [4, "problem", "K (Qty)", "This row says 2 firearms. Put each firearm on its own row, with its serial number."],
      [5, "problem", "H (Address or license)", "Add their address, or their license number if they're a licensee."],
      [6, "problem", "F (Date received)", '"2/30/2023" isn\'t a date Caliber can read. Write it like 7/15/2023.'],
      // Optional inventory details that can't be read are left blank, with a warning.
      [7, "ready", null, null],
      [8, "ready", null, null],
    ]);
    expect(rows.slice(0, 5).every((r) => r.send === null)).toBe(true);
    expect([byRow(rows, 7).send?.item?.upc, byRow(rows, 7).warnings]).toEqual([null, ["UPC left blank: the spreadsheet rounded it to a number like 1.23E+11 and lost digits."]]);
    expect([byRow(rows, 8).send?.item?.cost_cents, byRow(rows, 8).warnings]).toEqual([null, ["Cost left blank: the spreadsheet shows an error instead of a value."]]);
  });

  it("builds who it came from out of split name and address columns", async () => {
    const sheet = await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,First name,Last name,Street,City,State,Zip,Name and address\n"
      + "Ruger,10/22,R1,Rifle,.22 LR,2020-05-01,John,Smith,1 Main St,Boston,MA,2134,\n"
      + "Ruger,10/22,R2,Rifle,.22 LR,2020-05-01,,,,,,,\"Jane Doe\n9 Elm Rd\nAmes, IA 50010\"\n"
      + "Ruger,10/22,R3,Rifle,.22 LR,2020-05-01,,,,,,,\"Sports South, FFL 1-23-456-78-9A-12345\"\n");
    const { rows } = plan(sheet, FIREARMS);
    const from = (n: number) => {
      const e = byRow(rows, n).send?.entry;
      return [e?.acquired_from_name, e?.acquired_from_address, e?.acquired_from_license];
    };
    expect(from(2)).toEqual(["John Smith", "1 Main St, Boston, MA 02134", null]);
    expect(byRow(rows, 2).warnings).toEqual(["Put back the leading 0 the spreadsheet dropped from the ZIP code."]);
    expect(from(3)).toEqual(["Jane Doe", "9 Elm Rd, Ames, IA 50010", null]);
    expect(from(4)).toEqual(["Sports South", null, "1-23-456-78-9A-12345"]);
  });

  it("uses the person's choices for each type, and says where each line came from without page columns", async () => {
    const sheet = await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,FFL\nRuger,GP100,C1,Wheel gun,.357 Magnum,2020-05-01,Sports South,1-23-456-78-9A-12345\n");
    const { rows } = plan(sheet, FIREARMS, none, { ...noChoices(), type: { "wheel gun": "Revolver" } });
    expect(rows[0].send?.entry).toMatchObject({ type: "Revolver", brought_forward: "Paper bound book, row 2 of guns.csv" });
  });

  it("finds the same firearm twice in the file", async () => {
    const { rows } = plan(await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,FFL\n"
      + "Smith & Wesson,M&P9,D1,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345\n"
      + "S&W,M&P9,d1,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345\n"
      + "Ruger,LCP,D1,Pistol,.380 ACP,2020-05-01,Sports South,1-23-456-78-9A-12345\n"
      + "Hi-Point,C9,NSN,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345\n"
      + "Hi-Point,C9,NSN,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345\n"), FIREARMS);
    expect(rows.map((r) => [r.row, r.status])).toEqual([[2, "ready"], [3, "problem"], [4, "ready"], [5, "ready"], [6, "ready"]]);
    expect(byRow(rows, 3).reason).toBe("Same serial number and manufacturer as row 2. Each firearm goes in once: remove one of the rows.");
  });

  it("skips, ties in, or stops at what's already in the book and inventory", async () => {
    const sheet = await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,FFL\n"
      + ["S&W,M&P9,E1", "Glock,19,E2", "Ruger,10/22,E3", "Henry,H001,E4", "Marlin,336,E5", "Savage,110,E6", "Taurus,G3,E7"]
        .map((g) => `${g},Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345`).join("\n"));
    const existing: Existing = {
      lines: [
        { id: "l1", number: 5, serial: "E1", manufacturer: "Smith & Wesson", item_id: null },
        { id: "l3", number: 7, serial: "e3", manufacturer: "Ruger", item_id: "i3" },
        { id: "l4", number: 8, serial: "E4", manufacturer: "Henry", item_id: null },
        { id: "l6", number: 9, serial: "E6", manufacturer: "Mossberg", item_id: null },
      ],
      items: [
        { id: "i2", kind: "firearm", name: "Glock 19", brand: "Glock", serial: "E2", sku: null, upc: null, open_line: null },
        { id: "i3", kind: "firearm", name: "Ruger 10/22", brand: "Ruger", serial: "E3", sku: null, upc: null, open_line: 7 },
        { id: "i4", kind: "firearm", name: "Henry H001", brand: null, serial: "E4", sku: null, upc: null, open_line: null },
        { id: "i5", kind: "firearm", name: "Marlin 336", brand: "Marlin", serial: "E5", sku: null, upc: null, open_line: 12 },
      ],
    };
    const { rows, drafts } = plan(sheet, FIREARMS, existing);
    expect(lookupKeys(drafts).serials).toEqual(["E1", "E2", "E3", "E4", "E5", "E6", "E7"]);
    const r = (n: number) => byRow(rows, n);
    // The line is there: add the item, tied to it.
    expect(r(2).status).toBe("ready");
    expect(r(2).send).toMatchObject({ link_entry: "l1", item: { serial: "E1" } });
    expect(r(2).send?.entry).toBeUndefined();
    // The item is there: write the line, tied to it.
    expect(r(3).send).toMatchObject({ link_item: "i2", entry: { serial: "E2" } });
    expect(r(3).send?.item).toBeUndefined();
    // Both, already tied: nothing to do.
    expect([r(4).status, r(4).reason]).toEqual(["skip", "Already in your bound book (line 7) and inventory."]);
    // Both, not tied: tie them.
    expect(r(5).send).toEqual({ row: 5, link_entry: "l4", link_item: "i4" });
    // An item tied to another line: left alone.
    expect([r(6).status, r(6).reason]).toEqual(["skip", "Already in inventory (Marlin 336)."]);
    // The same serial on hand from another maker: stop and ask.
    expect(r(7).status).toBe("problem");
    expect(r(7).reason).toMatch(/already has serial E6 on hand: line 9, Mossberg/);
    expect(r(8).send).toMatchObject({ entry: { serial: "E7" }, item: { serial: "E7" } });

    const bookOnly = plan(sheet, { ...FIREARMS, toInventory: false }, existing).rows;
    expect(byRow(bookOnly, 2)).toMatchObject({ status: "skip", reason: "Already in your bound book (line 5)." });
    expect(byRow(bookOnly, 3).send).toEqual({ row: 3, entry: expect.objectContaining({ serial: "E2" }), link_item: "i2" });
    const inventoryOnly = plan(sheet, { ...FIREARMS, toBook: false }, existing).rows;
    expect(byRow(inventoryOnly, 3)).toMatchObject({ status: "skip", reason: "Already in inventory (Glock 19)." });
    expect(byRow(inventoryOnly, 2).send).toMatchObject({ link_entry: "l1", item: { serial: "E1" } });
  });

  it("finds a firearm with no serial number by where it was brought forward from", async () => {
    const sheet = await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,FFL,Page,Line\n"
      + "Winchester,1894,NSN,Rifle,.30-30,1990-05-01,Estate,1-23-456-78-9A-12345,3,4\n"
      + "Winchester,1894,NSN,Rifle,.30-30,1990-05-01,Estate,1-23-456-78-9A-12345,3,5\n");
    const existing: Existing = {
      lines: [{ id: "l9", number: 40, serial: "NSN", manufacturer: "Winchester", model: "1894", item_id: null, brought_forward: "Paper bound book, Page 3, Line 4" }],
      items: [],
    };
    const { rows, drafts } = plan(sheet, { ...FIREARMS, toInventory: false }, existing);
    expect(lookupKeys(drafts).refs).toEqual(["Paper bound book, Page 3, Line 4", "Paper bound book, Page 3, Line 5"]);
    expect(byRow(rows, 2)).toMatchObject({ status: "skip", reason: "Already in your bound book (line 40)." });
    expect(byRow(rows, 3).status).toBe("ready");
    expect(byRow(rows, 3).warnings).toEqual([expect.stringMatching(/no serial number from this maker and model on hand \(line 40\)/)]);
  });

  it("moves a SKU shared by several firearms into their notes", async () => {
    const sheet = await csv("Manufacturer,Model,Serial,Type,Caliber,Date received,Received from,FFL,SKU\n"
      + "Glock,19,F1,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345,G19\n"
      + "Glock,19,F2,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345,g19\n"
      + "Glock,17,F3,Pistol,9mm,2020-05-01,Sports South,1-23-456-78-9A-12345,G17\n");
    const { rows } = plan(sheet, FIREARMS);
    expect(rows.map((r) => [r.send?.item?.sku, r.send?.item?.notes])).toEqual([[null, "SKU: G19"], [null, "SKU: g19"], ["G17", null]]);
    expect(summarize(rows).warnings).toEqual([{ text: "A SKU on more than one item: kept in the notes.", rows: [2, 3] }]);
  });

  it("adds firearms to inventory only, from a list without bound book details", async () => {
    const sheet = await csv("Description,Serial,Condition,Price,Kind\nGlock 19 Gen5,G1,Used,$499.99,Firearm\nHolster,,,$40,Accessory\n");
    const { rows } = plan(sheet, { ...FIREARMS, toBook: false, defaultCondition: "new" });
    expect(byRow(rows, 2).send).toEqual({
      row: 2,
      item: expect.objectContaining({ kind: "firearm", name: "Glock 19 Gen5", serial: "G1", condition: "used", price_cents: 49999, received_on: TODAY, quantity: 1 }),
    });
    expect(byRow(rows, 3)).toMatchObject({ status: "skip", reason: "Not a firearm (Accessory). Import it with a stock list." });
  });
});

describe("importing other stock", () => {
  const sheet = () => csv("SKU,Description,Category,Qty,Unit Cost,Retail,UPC,Archived\n"
    + "HOL-1,Kydex holster,Holsters,4,29.5,59.99,,\n"
    + "AMMO-9,9mm 115gr FMJ 50rd,Handgun Ammo,120,14.25,21.99,36000291452,\n"
    + "GLK-19,Glock 19,Handguns,1,400,550,,\n"
    + "OLD-1,Old item,Misc,0,,,,yes\n"
    + "hol-1,Another holster,Holsters,1,,,,\n"
    + "TEE,T-shirt,Apparel,,,,36000291452,\n"
    + ",Gift card,,,,,,\n"
    + "SAFE-1,Gun safe,Safes,1,800,1200,,\n");

  it("adds each item with its kind, stock and prices", async () => {
    const { rows } = plan(await sheet(), STOCK);
    expect(rows.map((r) => [r.row, r.status])).toEqual([[2, "ready"], [3, "ready"], [4, "skip"], [5, "skip"], [6, "problem"], [7, "ready"], [8, "ready"], [9, "ready"]]);
    expect(byRow(rows, 2).send?.item).toEqual({
      kind: "accessory", name: "Kydex holster", brand: null, model: null, caliber: null, serial: null, sku: "HOL-1", upc: null, condition: "new",
      location: null, cost_cents: 2950, price_cents: 5999, reorder_point: null, received_on: TODAY, notes: null, quantity: 4,
    });
    expect(byRow(rows, 3).send?.item).toMatchObject({ kind: "ammunition", upc: "036000291452", quantity: 120 });
    expect(byRow(rows, 3).warnings).toEqual(["Put back the leading 0 the spreadsheet dropped from the UPC."]);
    expect(byRow(rows, 4).reason).toMatch(/^A firearm\. Bring firearms in with a firearm list/);
    expect(byRow(rows, 5).reason).toBe("Marked Archived in the file.");
    expect(byRow(rows, 6)).toMatchObject({ column: "A (SKU)", reason: "Same SKU as row 2. A SKU belongs to one item: change one of them, or leave one blank." });
    expect(byRow(rows, 7).send?.item).toMatchObject({ kind: "apparel", quantity: 0 });
    expect(byRow(rows, 7).warnings).toContain("Same UPC as row 3, so scanning it won't tell the two apart.");
    expect(byRow(rows, 8).send?.item).toMatchObject({ kind: "accessory", name: "Gift card" });
    expect(byRow(rows, 9).send?.item).toMatchObject({ kind: "accessory", name: "Gun safe" });
  });

  it("uses the person's choice of kind for each category", async () => {
    const { rows } = plan(await sheet(), STOCK, none, { ...noChoices(), kind: { safes: "other", misc: "part" } });
    expect(byRow(rows, 9).send?.item?.kind).toBe("other");
    expect(distinctValues(await sheet(), plan(await sheet(), STOCK).match, "kind").map((v) => [v.value, v.count])).toEqual([
      ["Holsters", 2], ["Apparel", 1], ["Handgun Ammo", 1], ["Handguns", 1], ["Misc", 1], ["Safes", 1],
    ]);
  });

  it("skips what's already in inventory", async () => {
    const existing: Existing = {
      lines: [],
      items: [
        { id: "x1", kind: "accessory", name: "Kydex Holster", brand: null, serial: null, sku: "hol-1", upc: null, open_line: null },
        { id: "x2", kind: "ammunition", name: "9mm box", brand: null, serial: null, sku: null, upc: "036000291452", open_line: null },
        { id: "x3", kind: "accessory", name: "gift card", brand: null, serial: null, sku: null, upc: null, open_line: null },
      ],
    };
    const { rows, drafts } = plan(await sheet(), STOCK, existing);
    expect(lookupKeys(drafts)).toMatchObject({
      skus: ["HOL-1", "AMMO-9", "hol-1", "TEE", "SAFE-1"],
      names: ["Kydex holster", "9mm 115gr FMJ 50rd", "Another holster", "T-shirt", "Gift card", "Gun safe"],
    });
    expect(byRow(rows, 2).reason).toBe("Already in inventory: Kydex Holster (SKU hol-1).");
    expect(byRow(rows, 3).reason).toBe("Already in inventory: 9mm box (UPC 036000291452).");
    expect(byRow(rows, 8).reason).toBe("Already in inventory: gift card.");
    const s = summarize(rows);
    // The T-shirt row shares the ammunition's UPC, so it's found in inventory too.
    expect(byRow(rows, 7).reason).toBe("Already in inventory: 9mm box (UPC 036000291452).");
    expect(s).toMatchObject({ ready: 1, skipped: 6, problems: 1, items: 1, lines: 0 });
    expect(s.skipReasons[0]).toEqual({ reason: "Already in inventory.", rows: [2, 3, 7, 8] });
  });
});

describe("helpers", () => {
  it("writes where a line was brought forward from, within 200 characters", () => {
    expect(broughtForward("Paper bound book", [{ header: "Page", value: "12" }, { header: "Line #", value: "7" }], "x.csv", 4)).toBe("Paper bound book, Page 12, Line #7");
    expect(broughtForward("FastBound", [{ header: "#", value: "88" }], "x.csv", 4)).toBe("FastBound, #88");
    expect(broughtForward("Paper bound book", [], "guns.xlsx", 14)).toBe("Paper bound book, row 14 of guns.xlsx");
    const long = broughtForward("Book", [{ header: "Note", value: "x".repeat(300) }], "a.csv", 1);
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
  });

  it("splits a name and address written together", () => {
    expect(splitCombined("John Smith\n123 Main St\nAmes, IA 50010")).toEqual({ name: "John Smith", address: "123 Main St, Ames, IA 50010", license: null });
    expect(splitCombined("Sports South, FFL# 1-23-456-78-9A-12345")).toEqual({ name: "Sports South", address: null, license: "1-23-456-78-9A-12345" });
    expect(splitCombined("Bob Jones, 9 Elm Rd, Ames, IA")).toEqual({ name: "Bob Jones", address: "9 Elm Rd, Ames, IA", license: null });
  });

  it("groups like messages, keeping what each one means", () => {
    const plan = (row: number, status: RowPlan["status"], reason: string | null, warnings: string[] = []): RowPlan => ({
      row, label: `Row ${row}`, status, reason, column: null, warnings, send: null,
      serial: null, maker: null, model: null, sku: null, upc: null, name: null, ref: null,
    });
    const s = summarize([
      plan(2, "ready", null, ["Already in your bound book (line 7): the inventory item will be tied to it."]),
      plan(3, "ready", null, ["Already in your bound book (line 9): the inventory item will be tied to it."]),
      plan(4, "ready", null, ["Already in inventory (Kimber Micro 9): the bound book line will be tied to it."]),
      plan(5, "ready", null, ["Already in your bound book (line 3) and inventory: they'll be tied together."]),
      plan(6, "ready", null, ["Check UPC 29465088228 against the barcode: it has 11 digits, and a UPC has 12."]),
      plan(7, "ready", null, ["Check UPC 90255900000 against the barcode: it has 11 digits, and a UPC has 12."]),
      plan(8, "skip", "Already in your bound book (line 4) and inventory."),
      plan(9, "skip", "Already in your bound book (line 5) and inventory, tied to other records. Check line 5."),
      plan(10, "skip", "Already in your bound book (line 6)."),
      plan(11, "skip", "Already in inventory (Glock 19)."),
      plan(12, "skip", "Already in inventory: Kydex Holster (SKU hol-1)."),
      plan(13, "skip", 'Status says "Sold".'),
    ]);
    expect(s.warnings).toEqual([
      { text: "Already in your bound book: the new inventory item will be tied to its line.", rows: [2, 3] },
      { text: "Check the UPC against the barcode: it has 11 digits, and a UPC has 12.", rows: [6, 7] },
      { text: "Already in inventory: the new bound book line will be tied to the item.", rows: [4] },
      { text: "Already in your bound book and inventory: they'll be tied together.", rows: [5] },
    ]);
    expect(s.skipReasons).toEqual([
      { reason: "Already in inventory.", rows: [11, 12] },
      { reason: "Already in your bound book and inventory.", rows: [8] },
      { reason: "Already in your bound book and inventory, but tied to other records: check those lines.", rows: [9] },
      { reason: "Already in your bound book.", rows: [10] },
      { reason: "Status says it's gone.", rows: [13] },
    ]);
  });

  it("lists row numbers", () => {
    expect(rowList([4])).toBe("row 4");
    expect(rowList([4, 7, 9])).toBe("rows 4, 7 and 9");
    expect(rowList([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)).toBe("rows 1, 2, 3 and 7 more");
  });

  it("matches makers however they're written", () => {
    expect(sameMaker("S&W", "Smith & Wesson Inc.")).toBe(true);
    expect(sameMaker("Sturm, Ruger & Co.", "Ruger")).toBe(true);
    expect(sameMaker("Colt's Manufacturing", "Colt")).toBe(true);
    expect(sameMaker("Lone Star Arms Inc", "Lone Star")).toBe(true);
    expect(sameMaker("Marlin", "Mossberg")).toBe(false);
  });
});

describe("the server's own check of each row", () => {
  const ctx = { kind: "firearms" as const, toBook: true, toInventory: true, today: TODAY };
  const entry = {
    manufacturer: "Glock", importer: null, model: "19", serial: "A1", type: "Pistol", caliber: "9mm", acquired_on: "2023-07-15",
    acquired_from_name: "Sports South", acquired_from_address: null, acquired_from_license: "1-23-456-78-9a-12345",
    brought_forward: "Paper bound book, Page 1", note: null,
  };
  const item = { kind: "firearm", name: "Glock 19", serial: "A1", quantity: 1, received_on: "2023-07-15", cost_cents: 41250 };

  it("passes a good row, cleaned", () => {
    const r = checkSendRow({ row: 4, entry, item }, ctx);
    expect(r).toEqual({ row: { row: 4, entry: { ...entry, acquired_from_license: "1-23-456-78-9A-12345" }, item: expect.objectContaining({ name: "Glock 19", quantity: 1, condition: "new" }) } });
  });

  it.each([
    [{ row: 4, entry: { ...entry, acquired_on: "2027-01-01" } }, "Row 4: The date received can't be in the future."],
    [{ row: 4, entry: { ...entry, brought_forward: null } }, "Row 4: Say where it's recorded now, such as paper book page 12, line 7."],
    [{ row: 4, item: { ...item, quantity: 2 } }, "Row 4: each firearm row is one firearm on hand."],
    [{ row: 4, item: { ...item, cost_cents: "412.50" } }, "Row 4: Check the cost and price: numbers like 24.99."],
    [{ row: 4, item: { ...item, extra: 1 } }, "Row 4: the inventory item isn't valid."],
    [{ row: 4, entry: { ...entry, store_id: "x" } }, "Row 4: the bound book line isn't valid."],
    [{ row: 4, entry, item: { ...item, serial: "B2" } }, "Row 4: the line and the item have different serial numbers."],
    [{ row: 4, link_item: "not-a-uuid", entry }, "Row 4: a link isn't valid."],
    [{ row: 4 }, "Row 4: nothing to import."],
    [{ row: 4, item, sneaky: true }, "Row 4: unexpected data."],
    [{ row: 0, item }, "A row is missing its number."],
  ])("refuses a bad row (%#)", (raw, error) => {
    expect(checkSendRow(raw, ctx)).toEqual({ error });
  });

  it("holds each import to what it was started for", () => {
    expect(checkSendRow({ row: 2, entry }, { ...ctx, toBook: false })).toEqual({ error: "Row 2: this import doesn't write the bound book." });
    expect(checkSendRow({ row: 2, item }, { ...ctx, toInventory: false })).toEqual({ error: "Row 2: this import doesn't add to inventory." });
    expect(checkSendRow({ row: 2, item }, { ...ctx, kind: "stock", toBook: false })).toEqual({ error: "Row 2: firearms go in through a firearm list." });
    expect(checkSendRow({ row: 2, item: { ...item, kind: "optic", serial: null, quantity: 5 } }, { ...ctx, kind: "stock", toBook: false })).toMatchObject({ row: { item: { kind: "optic", quantity: 5 } } });
    const link = "0b4f5a8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    expect(checkSendRow({ row: 2, link_item: link, link_entry: link }, ctx)).toEqual({ row: { row: 2, link_item: link, link_entry: link } });
  });
});

describe("what every field needs", () => {
  it("lists the columns a bound book import can't do without", () => {
    const groups = requiredGroups("firearms", true).map((g) => g.label);
    expect(groups).toEqual(["Manufacturer", "Model", "Serial number", "Type", "Caliber or gauge", "Date received", "Received from (name)", "Received from (address or license number)"]);
    const f: FieldKey[] = ["name"];
    expect(requiredGroups("stock", false).every((g) => g.any.some((k) => f.includes(k)))).toBe(true);
  });
});
