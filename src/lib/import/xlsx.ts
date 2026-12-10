/**
 * Excel workbooks (.xlsx, also saved by Google Sheets, Numbers and LibreOffice), read in the
 * browser with no extra library: the zip is opened with the browser's own decompression, and
 * only cell values and number formats are read. Dates, zero-padded numbers ("00123") and
 * line breaks come through as the spreadsheet shows them.
 */
import type { Cell, Sheet, SheetRow } from "@/lib/import/sheet";
import { ImportFileError } from "@/lib/import/sheet";

/** Largest part of a workbook that will be unpacked (a 50,000-row sheet is well under this). */
const MAX_PART = 400 * 1024 * 1024;

interface ZipEntry { method: number; compSize: number; size: number; offset: number; flags: number }

export function zipEntries(b: Uint8Array): Map<string, ZipEntry> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const damaged = () => new ImportFileError("This file isn't a complete workbook. Open it, save it again, and choose the new copy.");
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw damaged();
  let count = dv.getUint16(eocd + 10, true);
  let dir = dv.getUint32(eocd + 16, true);
  if (dir === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc < 0 || dv.getUint32(loc, true) !== 0x07064b50) throw damaged();
    const z = Number(dv.getBigUint64(loc + 8, true));
    if (z + 56 > b.length || dv.getUint32(z, true) !== 0x06064b50) throw damaged();
    count = Number(dv.getBigUint64(z + 32, true));
    dir = Number(dv.getBigUint64(z + 48, true));
  }
  const out = new Map<string, ZipEntry>();
  let p = dir;
  const names = new TextDecoder("utf-8");
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw damaged();
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    let compSize = dv.getUint32(p + 20, true);
    let size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    let offset = dv.getUint32(p + 42, true);
    const name = names.decode(b.subarray(p + 46, p + 46 + nameLen));
    if (size === 0xffffffff || compSize === 0xffffffff || offset === 0xffffffff) {
      for (let e = p + 46 + nameLen, end = e + extraLen; e + 4 <= end;) {
        const id = dv.getUint16(e, true);
        const len = dv.getUint16(e + 2, true);
        if (id === 1) {
          let q = e + 4;
          if (size === 0xffffffff) { size = Number(dv.getBigUint64(q, true)); q += 8; }
          if (compSize === 0xffffffff) { compSize = Number(dv.getBigUint64(q, true)); q += 8; }
          if (offset === 0xffffffff) offset = Number(dv.getBigUint64(q, true));
        }
        e += 4 + len;
      }
    }
    out.set(name.replace(/\\/g, "/").replace(/^\/+/, ""), { method, compSize, size, offset, flags });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new ImportFileError("Part of this workbook is damaged. Open it, save it again, and choose the new copy.");
    }
    if (chunk.done) break;
    total += chunk.value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ImportFileError("This workbook is too big to read here. Split it into files of up to 50,000 rows.");
    }
    parts.push(chunk.value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** One part of the zip, as text. */
export async function zipText(b: Uint8Array, entries: Map<string, ZipEntry>, name: string): Promise<string | null> {
  const e = entries.get(name);
  if (!e) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (e.offset + 30 > b.length || dv.getUint32(e.offset, true) !== 0x04034b50) {
    throw new ImportFileError("This file isn't a complete workbook. Open it, save it again, and choose the new copy.");
  }
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
  const data = b.subarray(start, start + e.compSize);
  if (e.flags & 1) {
    throw new ImportFileError("This workbook is password-protected. Open it, remove the password, save it, and choose it again.");
  }
  let raw: Uint8Array;
  if (e.method === 0) raw = data;
  else if (e.method === 8) raw = await inflate(data, MAX_PART);
  else throw new ImportFileError("This workbook is saved in a way Caliber can't read. Open it and save it as an Excel Workbook (.xlsx).");
  return new TextDecoder("utf-8").decode(raw);
}

// XML, just enough for workbook parts ---------------------------------------------------------

/** Attributes of a tag, keys as written ("r", "t", "r:id"). */
export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = xmlText(m[2] ?? m[3] ?? "");
  return out;
}

/** XML character references, and the _x000D_ escapes Office writes for control characters. */
export function xmlText(s: string): string {
  if (!s.includes("&") && !s.includes("_x")) return s;
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e: string) => {
      switch (e) {
        case "amp": return "&";
        case "lt": return "<";
        case "gt": return ">";
        case "quot": return '"';
        case "apos": return "'";
      }
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** The text of a string item: its <t> runs joined, leaving out phonetic guides (<rPh>). */
function runText(xml: string): string {
  const body = xml.replace(/<(\w+:)?rPh\b[\s\S]*?<\/(\w+:)?rPh>/g, "");
  let out = "";
  for (const m of body.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)) out += xmlText(m[1] ?? "");
  return out;
}

const tags = (xml: string, name: string) => xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b([^>]*?)(\\/?)>`, "g"));

/** A path in the zip, from a relationship target relative to `base` ("xl/"). */
function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (base + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}

function relationships(xml: string | null): { id: string; type: string; target: string }[] {
  if (!xml) return [];
  return [...tags(xml, "Relationship")].map((m) => {
    const a = attrs(m[1]);
    return { id: a.Id ?? "", type: a.Type ?? "", target: a.Target ?? "" };
  });
}

// Number formats -------------------------------------------------------------------------------

/** Built-in formats that show a date or time. */
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81]);

export interface CellStyle { date: boolean; pad: number }

/** Whether a number format shows a date, and how many digits it pads to ("00000" pads to 5). */
export function formatStyle(id: number, code: string | undefined): CellStyle {
  if (code === undefined) return { date: DATE_IDS.has(id), pad: 0 };
  const first = code.split(";")[0];
  const bare = first
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/[_*]./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
  const date = /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
  const pad = /^0{2,}$/.test(bare.trim()) ? bare.trim().length : 0;
  return { date, pad };
}

function styles(xml: string | null): CellStyle[] {
  if (!xml) return [];
  const codes = new Map<number, string>();
  for (const m of tags(xml, "numFmt")) {
    const a = attrs(m[1]);
    codes.set(Number(a.numFmtId), a.formatCode ?? "");
  }
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(xml)?.[1] ?? "";
  return [...tags(xfs, "xf")].map((m) => {
    const id = Number(attrs(m[1]).numFmtId ?? 0);
    return formatStyle(id, codes.get(id));
  });
}

// Cells ------------------------------------------------------------------------------------------

/** Column number (0 for A) from a cell reference like "AB12". */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}

/** A number as text the way a person would type it: 15 significant digits, no exponent for whole numbers. */
export function numberText(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return n.toFixed(0);
  return String(Number(n.toPrecision(15)));
}

/** "2023-07-15" for a spreadsheet date number (days since 1900, or 1904 on old Mac workbooks). Null when it isn't a real date. */
export function serialDate(serial: number, date1904: boolean): string | null {
  if (!Number.isFinite(serial)) return null;
  const days = Math.floor(serial + 1e-9);
  if (date1904) {
    if (days < 0 || days > 2_957_003) return null;
    return new Date(Date.UTC(1904, 0, 1 + days)).toISOString().slice(0, 10);
  }
  // Excel counts 1900-02-29, which never happened, as day 60.
  if (days < 1 || days === 60 || days > 2_958_465) return null;
  return new Date(Date.UTC(1899, 11, days < 60 ? 31 + days : 30 + days)).toISOString().slice(0, 10);
}

function sheetRows(xml: string, shared: string[], styleList: CellStyle[], date1904: boolean): { rows: SheetRow[]; uncalculated: number } {
  const rows: SheetRow[] = [];
  let uncalculated = 0;
  let lastRow = 0;
  const data = /<(?:\w+:)?sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?sheetData>)/.exec(xml)?.[1] ?? "";
  for (const rm of data.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const ra = attrs(rm[1]);
    const n = ra.r ? Number(ra.r) : lastRow + 1;
    lastRow = n;
    if (!rm[2]) continue;
    const cells: (Cell | undefined)[] = [];
    let lastCol = -1;
    for (const cm of rm[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ca = attrs(cm[1]);
      const col = ca.r ? columnIndex(ca.r) : lastCol + 1;
      lastCol = col;
      const inner = cm[2] ?? "";
      if (!inner) continue;
      const formula = /<(?:\w+:)?f\b/.test(inner);
      const vm = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner);
      const raw = vm ? xmlText(vm[1]) : null;
      const t = ca.t ?? "n";
      let cell: Cell | undefined;
      if (t === "s") {
        const s = raw === null ? undefined : shared[Number(raw)];
        if (s !== undefined) cell = { v: s };
      } else if (t === "inlineStr") {
        const is = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(inner);
        if (is) cell = { v: runText(is[1]) };
      } else if (t === "str" || t === "e") {
        if (raw !== null) cell = { v: raw };
      } else if (t === "b") {
        if (raw !== null) cell = { v: raw === "1" || raw.toLowerCase() === "true" ? "TRUE" : "FALSE" };
      } else if (t === "d") {
        if (raw !== null) cell = { v: raw.slice(0, 10), date: true };
      } else if (raw !== null && raw.trim() !== "") {
        const num = Number(raw);
        if (Number.isFinite(num)) {
          const style = styleList[Number(ca.s ?? 0)] ?? { date: false, pad: 0 };
          if (style.date) {
            cell = { v: serialDate(num, date1904) ?? numberText(num), n: num, date: true };
          } else {
            let v = numberText(num);
            if (style.pad && /^\d+$/.test(v) && v.length < style.pad) v = v.padStart(style.pad, "0");
            cell = { v, n: num, ...(style.pad ? { pad: style.pad } : {}) };
          }
        } else {
          cell = { v: raw };
        }
      }
      if (!cell && formula) uncalculated++;
      if (cell && cell.v !== "") {
        if (formula) cell.formula = true;
        cells[col] = cell;
      }
    }
    if (cells.length) rows.push({ n, cells });
  }
  return { rows, uncalculated };
}

export interface XlsxBook {
  sheets: (Sheet & { uncalculated: number })[];
  date1904: boolean;
}

/** Every sheet's rows (cells with a value only), in workbook order. */
export async function readXlsx(b: Uint8Array): Promise<XlsxBook> {
  const entries = zipEntries(b);
  const root = relationships(await zipText(b, entries, "_rels/.rels"));
  const main = root.find((r) => r.type.endsWith("/officeDocument"));
  const workbookPath = main ? resolve("", main.target) : "xl/workbook.xml";
  const workbook = await zipText(b, entries, workbookPath);
  if (!workbook) {
    if (entries.has("xl/workbook.bin")) {
      throw new ImportFileError("This is an Excel Binary Workbook (.xlsb). Open it in Excel and save it as an Excel Workbook (.xlsx) or CSV.");
    }
    throw new ImportFileError("This zip file isn't an Excel workbook. Choose a .xlsx or .csv file.");
  }
  const base = workbookPath.includes("/") ? workbookPath.slice(0, workbookPath.lastIndexOf("/") + 1) : "";
  const rels = relationships(await zipText(b, entries, `${base}_rels/${workbookPath.slice(base.length)}.rels`));
  const target = (suffix: string) => {
    const r = rels.find((x) => x.type.endsWith(suffix));
    return r ? resolve(base, r.target) : null;
  };
  const pr = /<(?:\w+:)?workbookPr\b([^>]*)>/.exec(workbook);
  const date1904 = pr ? /^(1|true)$/i.test(attrs(pr[1]).date1904 ?? "") : false;

  const sharedPath = target("/sharedStrings");
  const sharedXml = sharedPath ? await zipText(b, entries, sharedPath) : await zipText(b, entries, `${base}sharedStrings.xml`);
  const shared: string[] = [];
  if (sharedXml) {
    for (const m of sharedXml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) shared.push(runText(m[1] ?? ""));
  }
  const stylePath = target("/styles");
  const styleList = styles(stylePath ? await zipText(b, entries, stylePath) : await zipText(b, entries, `${base}styles.xml`));

  const sheets: XlsxBook["sheets"] = [];
  for (const m of tags(workbook, "sheet")) {
    const a = attrs(m[1]);
    const rid = Object.entries(a).find(([k]) => /(^|:)id$/.test(k) && k !== "sheetId")?.[1];
    const rel = rels.find((r) => r.id === rid);
    if (!rel || !rel.type.endsWith("/worksheet")) continue; // chart sheets and the like
    const xml = await zipText(b, entries, resolve(base, rel.target));
    if (xml === null) continue;
    const { rows, uncalculated } = sheetRows(xml, shared, styleList, date1904);
    sheets.push({ name: a.name ?? `Sheet ${sheets.length + 1}`, hidden: a.state === "hidden" || a.state === "veryHidden", rows, uncalculated });
  }
  if (sheets.length === 0) throw new ImportFileError("This workbook has no sheets to read.");
  return { sheets, date1904 };
}
