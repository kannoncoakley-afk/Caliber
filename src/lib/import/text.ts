/**
 * Text files: working out how the characters were saved, and splitting a CSV (or tab,
 * semicolon or pipe separated) file into rows the way Excel does.
 */

export type Encoding = "UTF-8" | "UTF-16LE" | "UTF-16BE" | "Windows-1252" | "Mac";

/** The TextDecoder label for each encoding. */
const LABEL: Record<Encoding, string> = {
  "UTF-8": "utf-8", "UTF-16LE": "utf-16le", "UTF-16BE": "utf-16be", "Windows-1252": "windows-1252", Mac: "macintosh",
};

export interface Decoded {
  text: string;
  encoding: Encoding;
  /** No byte order mark said how it was saved, and it has characters beyond plain English letters. */
  guessed: boolean;
}

/**
 * The text in a file's bytes. A byte order mark says the encoding. Without one: UTF-16 if every
 * other byte is zero, UTF-8 if it reads as UTF-8, otherwise Windows-1252 (what Excel on Windows
 * saves as plain "CSV"). Pass `as` to read it another way (Excel on a Mac saves plain CSV as "Mac").
 */
export function decodeText(bytes: Uint8Array, as?: Encoding): Decoded {
  const read = (enc: Encoding, from = 0) => new TextDecoder(LABEL[enc]).decode(bytes.subarray(from));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: read("UTF-8", 3), encoding: "UTF-8", guessed: false };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: read("UTF-16LE", 2), encoding: "UTF-16LE", guessed: false };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: read("UTF-16BE", 2), encoding: "UTF-16BE", guessed: false };
  if (as) return { text: read(as), encoding: as, guessed: false };
  const sample = bytes.subarray(0, 4096 - (Math.min(bytes.length, 4096) % 2));
  let even = 0, odd = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) { if (i % 2) odd++; else even++; }
  const half = sample.length / 2;
  if (half >= 2 && odd > half * 0.3 && even < half * 0.02) return { text: read("UTF-16LE"), encoding: "UTF-16LE", guessed: false };
  if (half >= 2 && even > half * 0.3 && odd < half * 0.02) return { text: read("UTF-16BE"), encoding: "UTF-16BE", guessed: false };
  const plain = bytes.every((b) => b < 0x80);
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "UTF-8", guessed: false };
  } catch {
    return { text: read("Windows-1252"), encoding: "Windows-1252", guessed: !plain };
  }
}

/** Words with characters beyond plain English letters: shown so a person can tell whether the file read correctly. */
export function specialWords(text: string, max = 6): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/[^\s,;|\t"]*[^\x00-\x7f][^\s,;|\t"]*/g)) {
    out.add(m[0].slice(0, 40));
    if (out.size >= max) break;
  }
  return [...out];
}

export type Delimiter = "," | "\t" | ";" | "|";
const DELIMITERS: Delimiter[] = [",", "\t", ";", "|"];

/** Splits text into rows. Quoted fields can hold the delimiter, quotes ("") and line breaks. A stray quote mid-field is kept as written. */
export function splitRows(text: string, delimiter: Delimiter, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const n = text.length;
  while (i < n && rows.length < limit) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      // Plain characters up to the next quote, in one go.
      const next = text.indexOf('"', i);
      const end = next < 0 ? n : next;
      field += text.slice(i, end);
      i = end;
      continue;
    }
    if (c === '"' && field === "") { quoted = true; i++; continue; }
    if (c === delimiter) { row.push(field); field = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c;
    i++;
  }
  if (rows.length < limit && (field !== "" || row.length > 0 || quoted)) { row.push(field); rows.push(row); }
  return rows;
}

/** Which delimiter splits the first rows most evenly into more than one column. Commas win ties. */
export function detectDelimiter(text: string): Delimiter {
  const head = text.slice(0, 64_000);
  let best: { d: Delimiter; score: number } = { d: ",", score: 0 };
  for (const d of DELIMITERS) {
    const rows = splitRows(head, d, 60).filter((r) => r.some((c) => c.trim() !== ""));
    if (rows.length > 1 && head.length === 64_000) rows.pop(); // the last row may be cut off
    if (rows.length === 0) continue;
    const counts = new Map<number, number>();
    for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    let mode = 1, modeRows = 0;
    for (const [len, k] of counts) if (len > 1 && (k > modeRows || (k === modeRows && len > mode))) { mode = len; modeRows = k; }
    if (mode < 2) continue;
    // Rows that split the same way, then how many columns.
    const score = (modeRows / rows.length) * 1000 + Math.min(mode, 200);
    if (score > best.score) best = { d, score };
  }
  return best.d;
}

/**
 * Rows of a delimited file. A first line like "sep=;" (which Excel writes and hides) sets the
 * delimiter and isn't a row. Blank lines stay, so row numbers match what a spreadsheet shows.
 */
export function parseDelimited(text: string, delimiter?: Delimiter): { rows: string[][]; delimiter: Delimiter } {
  let body = text.replace(/^﻿/, "");
  const sep = /^"?sep=(.)"?\r?\n/i.exec(body);
  let d = delimiter;
  if (sep) {
    body = body.slice(sep[0].length);
    if (!d && DELIMITERS.includes(sep[1] as Delimiter)) d = sep[1] as Delimiter;
  }
  d ??= detectDelimiter(body);
  return { rows: splitRows(body, d), delimiter: d };
}

/** Tables in an HTML page, as rows (some older programs save "Excel" files that are really web pages). */
export function htmlTables(html: string): string[][][] {
  const tables: string[][][] = [];
  for (const t of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows: string[][] = [];
    for (const tr of t[1].matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/table>|$)/gi)) {
      const row: string[] = [];
      for (const td of tr[1].matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi)) {
        const text = htmlText(td[3].replace(/<\/t[dh]>[\s\S]*$/i, ""));
        row.push(text);
        const span = /colspan\s*=\s*["']?(\d+)/i.exec(td[2]);
        for (let k = 1; k < Math.min(Number(span?.[1] ?? 1), 100); k++) row.push("");
      }
      rows.push(row);
    }
    tables.push(rows);
  }
  return tables;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", eacute: "é" };

function htmlText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return NAMED[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}
