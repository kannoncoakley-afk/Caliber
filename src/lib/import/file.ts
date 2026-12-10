/**
 * Opening a file someone chose: Excel workbooks, CSV and other delimited text, and the web-page
 * "Excel" files some older programs save. Anything else gets a plain message saying how to save
 * it in a form Caliber reads.
 */
import { ImportFileError, type Sheet, type SheetRow } from "@/lib/import/sheet";
import { decodeText, htmlTables, parseDelimited, specialWords, type Delimiter, type Encoding } from "@/lib/import/text";
import { readXlsx, zipEntries } from "@/lib/import/xlsx";

/** Files bigger than this are refused before reading. */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;

export interface Workbook {
  format: "xlsx" | "csv" | "html";
  sheets: Sheet[];
  /** Old Mac workbooks count dates from 1904. */
  date1904: boolean;
  /** Text files: how the characters were read. */
  encoding?: Encoding;
  /** The encoding was a guess: show `samples` so the person can check them. */
  guessed?: boolean;
  samples?: string[];
  delimiter?: Delimiter;
  /** Formula cells with no saved result (the file was made by a program that doesn't calculate). */
  uncalculated: number;
}

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

function textRows(rows: string[][]): SheetRow[] {
  const out: SheetRow[] = [];
  rows.forEach((r, i) => {
    if (r.some((v) => v !== "")) out.push({ n: i + 1, cells: r.map((v) => (v === "" ? undefined : { v })) });
  });
  return out;
}

/** Reads a chosen file. `as` reads a text file with that encoding instead of the guess. */
export async function readSpreadsheet(bytes: Uint8Array, fileName: string, as?: Encoding): Promise<Workbook> {
  if (bytes.length === 0) throw new ImportFileError("This file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new ImportFileError("This file is over 60 MB. Split it into smaller files and import each one.");
  const name = fileName.toLowerCase();

  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    const entries = zipEntries(bytes);
    if (entries.has("content.xml") && entries.has("mimetype")) {
      throw new ImportFileError("This is an OpenDocument spreadsheet (.ods). Open it and save it as Excel (.xlsx) or CSV, then choose the new file.");
    }
    if ([...entries.keys()].some((k) => k.startsWith("Index/") || k.endsWith(".iwa"))) {
      throw new ImportFileError("This is a Numbers file. In Numbers choose File > Export To > Excel (or CSV), then choose the new file.");
    }
    const book = await readXlsx(bytes);
    return { format: "xlsx", sheets: book.sheets.map(({ uncalculated: _, ...s }) => s), date1904: book.date1904, uncalculated: book.sheets.reduce((n, s) => n + s.uncalculated, 0) };
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    throw new ImportFileError(
      "This is an older Excel file (.xls) or a password-protected workbook. Open it in Excel, remove any password, "
      + "choose File > Save As > Excel Workbook (.xlsx) or CSV, then choose the new file.",
    );
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) {
    throw new ImportFileError("This is a PDF, which keeps a printed page rather than rows Caliber can read. Export a CSV or Excel file from your old program instead (or ask its support team how).");
  }
  if (/\.(xlsb|numbers|ods|doc|docx|zip|rar|7z|jpg|jpeg|png|heic|gif)$/.test(name)) {
    throw new ImportFileError("Caliber reads Excel workbooks (.xlsx) and CSV files. Save or export your list as one of those, then choose it.");
  }

  const decoded = decodeText(bytes, as);
  const text = decoded.text;
  const head = text.slice(0, 2000).trimStart().toLowerCase();
  if (head.startsWith("<?xml") && head.includes("urn:schemas-microsoft-com:office:spreadsheet")) {
    throw new ImportFileError("This is an Excel 2003 XML spreadsheet. Open it in Excel and save it as an Excel Workbook (.xlsx) or CSV.");
  }
  if (/^<(!doctype html|html|table|meta|head|body)\b/.test(head) || (head.startsWith("<") && /<table\b/i.test(text.slice(0, 200_000)))) {
    const tables = htmlTables(text);
    const best = tables.sort((a, b) => b.length - a.length)[0];
    if (!best || best.length === 0) throw new ImportFileError("This file is a web page with no table in it. Export a CSV or Excel file instead.");
    return { format: "html", sheets: [{ name: "Table", hidden: false, rows: textRows(best) }], date1904: false, uncalculated: 0, encoding: decoded.encoding };
  }
  // Binary files that aren't text read as lots of control characters.
  const sample = text.slice(0, 4000);
  const control = (sample.match(/[\x00-\x08\x0e-\x1f]/g) ?? []).length;
  if (control > sample.length * 0.05) {
    throw new ImportFileError("This doesn't look like a spreadsheet. Choose an Excel workbook (.xlsx) or a CSV file.");
  }
  const { rows, delimiter } = parseDelimited(text);
  return {
    format: "csv",
    sheets: [{ name: fileName.replace(/\.[^.]*$/, "") || "Sheet", hidden: false, rows: textRows(rows) }],
    date1904: false,
    uncalculated: 0,
    encoding: decoded.encoding,
    guessed: decoded.guessed,
    samples: decoded.guessed ? specialWords(text) : undefined,
    delimiter,
  };
}
