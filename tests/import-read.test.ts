import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSpreadsheet } from "@/lib/import/file";
import { columnLetter, ImportFileError, type Sheet } from "@/lib/import/sheet";
import { decodeText, detectDelimiter, htmlTables, parseDelimited, specialWords } from "@/lib/import/text";
import { columnIndex, formatStyle, numberText, serialDate, xmlText } from "@/lib/import/xlsx";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/import/${name}`, import.meta.url)));
const enc = (s: string) => new TextEncoder().encode(s);

/** A zip of text files, the way spreadsheet programs write them (deflated unless `stored`). */
async function zip(files: Record<string, string>, stored = false): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc(text);
    const data = stored ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const n = enc(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, stored ? 0 : 8, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, n.length, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(10, stored ? 0 : 8, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, raw.length, true);
    dir.setUint16(28, n.length, true);
    dir.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), n, data);
    central.push(new Uint8Array(dir.buffer), n);
    offset += 30 + n.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const NS = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** A small workbook written the unusual ways some programs do: prefixed tags, inline strings, 1904 dates. */
const oddWorkbook = (sheetXml: string, opts: { date1904?: boolean; styles?: string } = {}) => ({
  "[Content_Types].xml": "<Types/>",
  "_rels/.rels": '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml": `<x:workbook ${NS}>${opts.date1904 ? '<x:workbookPr date1904="1"/>' : ""}<x:sheets><x:sheet name="Guns &amp; Gear" sheetId="1" r:id="rId7"/></x:sheets></x:workbook>`,
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/../worksheets/data.xml"/><Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  "xl/styles.xml": opts.styles ?? `<x:styleSheet ${NS}><x:numFmts><x:numFmt numFmtId="170" formatCode="[$-409]mmmm d, yyyy;@"/></x:numFmts><x:cellXfs><x:xf numFmtId="0"/><x:xf numFmtId="170"/><x:xf numFmtId="49"/></x:cellXfs></x:styleSheet>`,
  "xl/worksheets/data.xml": `<x:worksheet ${NS}><x:sheetData>${sheetXml}</x:sheetData></x:worksheet>`,
});

const values = (s: Sheet) => s.rows.map((r) => ({ n: r.n, v: Array.from(r.cells, (c) => c?.v ?? "") }));

describe("reading text", () => {
  it("knows UTF-8, UTF-16 and Windows-1252 files", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x43, 0x61, 0x66, 0xc3, 0xa9]))).toEqual({ text: "Café", encoding: "UTF-8", guessed: false });
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0xe9, 0x00]))).toMatchObject({ text: "Aé", encoding: "UTF-16LE" });
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x41, 0x00, 0xe9]))).toMatchObject({ text: "Aé", encoding: "UTF-16BE" });
    expect(decodeText(enc("Plain, text"))).toEqual({ text: "Plain, text", encoding: "UTF-8", guessed: false });
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xc3, 0xa9]))).toMatchObject({ text: "Café", encoding: "UTF-8" });
    // Excel on Windows: é is one byte, 0xE9; “ ” are 0x93 0x94.
    const win = new Uint8Array([0x4a, 0x6f, 0x73, 0xe9, 0x2c, 0x93, 0x51, 0x94]);
    expect(decodeText(win)).toEqual({ text: "José,“Q”", encoding: "Windows-1252", guessed: true });
    // Excel on a Mac: é is 0x8E. Read as Windows it comes out wrong, so the person can pick Mac.
    expect(decodeText(new Uint8Array([0x4a, 0x6f, 0x73, 0x8e]), "Mac").text).toBe("José");
    // UTF-16 with no byte order mark.
    expect(decodeText(new Uint8Array([0x41, 0, 0x42, 0, 0x2c, 0, 0x43, 0]))).toMatchObject({ text: "AB,C", encoding: "UTF-16LE" });
  });

  it("shows words with special characters so the person can check them", () => {
    expect(specialWords("Name,City\nJosé,Montréal\nBob,Ames")).toEqual(["José", "Montréal"]);
  });

  it("splits rows the way Excel does", () => {
    const text = 'Serial,Model,Notes\r\nA1,"Model ""X""","line one\nline two"\n\nB2,12" barrel,"a, b"\n"C3",,\n';
    expect(parseDelimited(text)).toEqual({
      delimiter: ",",
      rows: [["Serial", "Model", "Notes"], ["A1", 'Model "X"', "line one\nline two"], [""], ["B2", '12" barrel', "a, b"], ["C3", "", ""]],
    });
  });

  it("finds the delimiter: commas, semicolons, tabs or pipes", () => {
    expect(detectDelimiter("a;b;c\n1;2,5;3\n4;5;6")).toBe(";");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    expect(detectDelimiter("a|b|c\n1|2|3")).toBe("|");
    expect(detectDelimiter("Name,Address\n\"Smith; John\",\"1 Main St; Apt 2\"")).toBe(",");
    expect(detectDelimiter("just one column\nsecond")).toBe(",");
    const sep = parseDelimited("sep=;\nA;B\n1;2,50\n");
    expect(sep).toEqual({ delimiter: ";", rows: [["A", "B"], ["1", "2,50"]] });
  });

  it("reads tables from the web-page files some programs save as Excel", () => {
    const html = "<html><body><table><tr><th>Serial</th><th colspan=2>Make &amp; model</th></tr><tr><td>A1</td><td>Glock<br>19</td><td>&nbsp;</td></tr></table></body></html>";
    expect(htmlTables(html)).toEqual([[["Serial", "Make & model", ""], ["A1", "Glock\n19", ""]]]);
  });
});

describe("workbook details", () => {
  it("turns spreadsheet date numbers into dates", () => {
    expect(serialDate(1, false)).toBe("1900-01-01");
    expect(serialDate(59, false)).toBe("1900-02-28");
    expect(serialDate(60, false)).toBeNull(); // Excel's 1900-02-29, which never happened
    expect(serialDate(61, false)).toBe("1900-03-01");
    expect(serialDate(45122, false)).toBe("2023-07-15");
    expect(serialDate(45122.75, false)).toBe("2023-07-15");
    expect(serialDate(0, true)).toBe("1904-01-01");
    expect(serialDate(43660, true)).toBe("2023-07-15");
    expect(serialDate(-1, false)).toBeNull();
  });

  it("tells date formats and zero-padded formats from others", () => {
    expect(formatStyle(14, undefined)).toEqual({ date: true, pad: 0 });
    expect(formatStyle(4, undefined)).toEqual({ date: false, pad: 0 });
    expect(formatStyle(170, "[$-409]mmmm d, yyyy;@")).toEqual({ date: true, pad: 0 });
    expect(formatStyle(171, "dd/mm/yy hh:mm")).toEqual({ date: true, pad: 0 });
    expect(formatStyle(172, '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)')).toEqual({ date: false, pad: 0 });
    expect(formatStyle(173, "[Red]#,##0;[Blue]-#,##0")).toEqual({ date: false, pad: 0 });
    expect(formatStyle(174, "000000000000")).toEqual({ date: false, pad: 12 });
    expect(formatStyle(175, '0.00 "days"')).toEqual({ date: false, pad: 0 });
    expect(formatStyle(176, "General")).toEqual({ date: false, pad: 0 });
    expect(formatStyle(177, "[h]:mm")).toEqual({ date: true, pad: 0 });
  });

  it("writes numbers the way a person types them", () => {
    expect(numberText(764503037108)).toBe("764503037108");
    expect(numberText(0.1 + 0.2)).toBe("0.3");
    expect(numberText(12.5)).toBe("12.5");
    expect(numberText(-3)).toBe("-3");
  });

  it("reads cell references, columns and escapes", () => {
    expect(columnIndex("A1")).toBe(0);
    expect(columnIndex("Z9")).toBe(25);
    expect(columnIndex("AA10")).toBe(26);
    expect(columnIndex("XFD1")).toBe(16383);
    expect([0, 25, 26, 701, 702].map(columnLetter)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
    expect(xmlText("Smith &amp; Wesson &#8217;&#x41;_x000D__x000A_x_x005F_x0041_")).toBe("Smith & Wesson ’A\r\nx_x0041_");
  });
});

describe("opening files", () => {
  it("reads a workbook saved by openpyxl (Python), with its dates, number formats and hidden sheet", async () => {
    const book = await readSpreadsheet(fixture("openpyxl.xlsx"), "guns.xlsx");
    expect(book.format).toBe("xlsx");
    expect(book.date1904).toBe(false);
    expect(book.sheets.map((s) => [s.name, s.hidden])).toEqual([["Firearms", false], ["Stock", false], ["Old", true]]);
    const guns = book.sheets[0];
    expect(guns.rows.map((r) => r.n)).toEqual([1, 3, 4, 5, 6, 7, 8]);
    const row = (n: number) => guns.rows.find((r) => r.n === n)!.cells;
    expect(row(3).map((c) => c?.v)).toEqual(["Manufacturer", "Model", "Serial #", "Type", "Caliber", "Date Received", "Received From",
      "Address", "FFL #", "Page", "Line", "UPC", "Cost", "Price", "Notes", "Disposition Date"]);
    expect(row(4)[5]).toEqual({ v: "2023-07-15", n: 45122, date: true });
    expect(row(4)[11]).toMatchObject({ v: "764503037108", pad: 12 });
    expect(row(4)[12]).toMatchObject({ v: "412.5", n: 412.5 });
    expect(row(5)[2]).toEqual({ v: "123456", n: 123456 }); // a serial stored as a number
    expect(row(5)[7]?.v).toBe("123 Main St\nDes Moines, IA 50309");
    expect(row(5)[11]?.v).toBe("36000291452"); // a UPC that lost its leading zero
    expect(row(5)[14]?.v).toBe("Consigned from estate"); // rich text runs joined
    expect(row(6)[2]?.v).toBe("000789");
    expect(row(6)[5]?.v).toBe("2024-02-29");
    expect(row(7)[5]).toMatchObject({ v: "2022-11-03", date: true });
    expect(row(4)[16]).toBeUndefined(); // a formula openpyxl couldn't calculate
    expect(book.uncalculated).toBe(1);
    expect(book.sheets[1].rows[1].cells.map((c) => c?.v)).toEqual(["HOL-1", "Kydex holster", "Holsters", "4", "29.5", "59.99", "TRUE"]);
  });

  it("reads the same workbook saved again by LibreOffice", async () => {
    const book = await readSpreadsheet(fixture("libreoffice.xlsx"), "guns.xlsx");
    const guns = book.sheets[0];
    const row = (n: number) => guns.rows.find((r) => r.n === n)!.cells;
    expect(row(4)[5]).toMatchObject({ v: "2023-07-15", date: true });
    expect(row(4)[11]?.v).toBe("764503037108");
    expect(row(5)[2]?.v).toBe("123456");
    expect(row(5)[7]?.v).toBe("123 Main St\nDes Moines, IA 50309");
    expect(row(6)[2]?.v).toBe("000789");
    expect(row(4)[16]).toMatchObject({ v: "825", formula: true }); // LibreOffice saved the result
  });

  it("reads workbooks written with prefixed tags, inline strings, 1904 dates and no compression", async () => {
    const sheet = '<x:row r="2"><x:c r="A2" t="inlineStr"><x:is><x:t>Serial</x:t></x:is></x:c><x:c r="C2" t="inlineStr"><x:is><x:r><x:t xml:space="preserve">Date </x:t></x:r><x:r><x:t>in</x:t></x:r><x:rPh><x:t>ignored</x:t></x:rPh></x:is></x:c></x:row>'
      + '<x:row><x:c t="str"><x:f>A1</x:f><x:v>AB&amp;12</x:v></x:c><x:c t="b"><x:v>1</x:v></x:c><x:c s="1"><x:v>43660</x:v></x:c><x:c t="e"><x:v>#N/A</x:v></x:c><x:c s="2"><x:v>00123</x:v></x:c></x:row>';
    for (const stored of [false, true]) {
      const book = await readSpreadsheet(await zip(oddWorkbook(sheet, { date1904: true }), stored), "odd.xlsx");
      expect(book.date1904).toBe(true);
      expect(book.sheets[0].name).toBe("Guns & Gear");
      expect(values(book.sheets[0])).toEqual([
        { n: 2, v: ["Serial", "", "Date in"] },
        { n: 3, v: ["AB&12", "TRUE", "2023-07-15", "#N/A", "123"] },
      ]);
    }
  });

  it("reads CSV files, keeping row numbers as a spreadsheet shows them", async () => {
    const book = await readSpreadsheet(enc("Serial;Make\n\nA1;Glock\n"), "export.csv");
    expect(book).toMatchObject({ format: "csv", delimiter: ";", encoding: "UTF-8", guessed: false });
    expect(values(book.sheets[0])).toEqual([{ n: 1, v: ["Serial", "Make"] }, { n: 3, v: ["A1", "Glock"] }]);
    const win = await readSpreadsheet(new Uint8Array([...enc("Name\nJos"), 0xe9, ...enc("\n")]), "x.csv");
    expect(win).toMatchObject({ encoding: "Windows-1252", guessed: true, samples: ["José"] });
    expect(win.sheets[0].rows[1].cells[0]?.v).toBe("José");
  });

  it("reads web-page files saved as .xls", async () => {
    const book = await readSpreadsheet(enc("<table><tr><td>Serial</td><td>Make</td></tr><tr><td>A1</td><td>Ruger</td></tr></table>"), "export.xls");
    expect(book.format).toBe("html");
    expect(values(book.sheets[0])).toEqual([{ n: 1, v: ["Serial", "Make"] }, { n: 2, v: ["A1", "Ruger"] }]);
  });

  it.each([
    [new Uint8Array(0), "x.csv", /empty/],
    [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "old.xls", /older Excel file \(\.xls\) or a password-protected/],
    [enc("%PDF-1.7 ..."), "book.pdf", /PDF/],
    [enc('<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">'), "x.xml", /Excel 2003 XML/],
    [new Uint8Array([1, 2, 3, 0, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4]), "x.bin", /doesn't look like a spreadsheet/],
    [enc("PK\x03\x04 not really a zip"), "x.xlsx", /isn't a complete workbook/],
    [enc("hello"), "photo.jpg", /reads Excel workbooks/],
  ])("explains files it can't read (%#)", async (bytes, name, msg) => {
    const err = await readSpreadsheet(bytes, name).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportFileError);
    expect((err as Error).message).toMatch(msg);
  });

  it("explains OpenDocument and Numbers files", async () => {
    await expect(readSpreadsheet(await zip({ mimetype: "application/vnd.oasis.opendocument.spreadsheet", "content.xml": "<x/>" }), "a.ods")).rejects.toThrow(/OpenDocument/);
    await expect(readSpreadsheet(await zip({ "Index/Document.iwa": "x" }), "a.numbers")).rejects.toThrow(/Numbers/);
    await expect(readSpreadsheet(await zip({ "xl/workbook.bin": "x" }), "a.xlsb")).rejects.toThrow(/xlsb/);
  });
});
