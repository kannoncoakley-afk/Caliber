/**
 * Reading values out of spreadsheet cells: text, dates, dollar amounts, counts, UPCs, serial
 * numbers and license numbers, including the damage spreadsheets do to them (dropped leading
 * zeros, numbers turned into 1.23E+11, dates written several ways).
 */
import { isDateString } from "@/lib/dates";
import { FIREARM_TYPES, NO_SERIAL } from "@/lib/book";
import type { ItemKind } from "@/lib/types";
import type { Cell } from "@/lib/import/sheet";
import { serialDate } from "@/lib/import/xlsx";

/**
 * A cell's text, cleaned: spaces and line breaks collapsed (kept as line breaks with
 * `keepLines`), invisible characters removed, and the ' that Caliber's own downloads put in
 * front of =, +, - and @ taken off again.
 */
export function cellText(c: Cell | undefined, keepLines = false): string {
  if (!c) return "";
  let s = c.v.replace(/[​-‍⁠﻿]/g, "").replace(/ /g, " ");
  if (/^'[=+\-@\t\r]/.test(s)) s = s.slice(1);
  s = keepLines
    ? s.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n")
    : s.replace(/\s+/g, " ");
  return s.trim();
}

/** Error values a spreadsheet shows when a formula fails (#N/A, #REF! and so on). */
export const isSheetError = (s: string) => /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!|FIELD!|BLOCKED!|UNKNOWN!|GETTING_DATA)$/i.test(s);

/** A long number a spreadsheet has rewritten in scientific notation, like 1.23457E+11: its digits are lost. */
export const isScientific = (s: string) => /^-?\d(\.\d+)?e[+-]\d+$/i.test(s.trim());

export type DateOrder = "mdy" | "dmy";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** 1 to 12 for a month's name or its first three letters or more ("Jul", "Sept", "October"); 0 otherwise. */
function monthOf(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  return w.length < 3 ? 0 : MONTHS.findIndex((m) => m.startsWith(w)) + 1;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Four-digit year for a two-digit one: the latest year that isn't after `today`'s. */
export function fullYear(yy: number, today: string): number {
  const now = Number(today.slice(0, 4));
  const century = Math.floor(now / 100) * 100;
  return century + yy <= now ? century + yy : century - 100 + yy;
}

function ymd(y: number, m: number, d: number): string | null {
  const s = `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
  return isDateString(s) ? s : null;
}

/** Day/month/year parts of a numeric date like 7/15/2023 or 15.07.23, without deciding the order. */
function numericParts(s: string): [number, number, string] | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  return m ? [Number(m[1]), Number(m[2]), m[3]] : null;
}

const stripTime = (s: string) => s
  .replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, "")
  .replace(/(?:[ T]|,\s*)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?\s*(?:z|utc|gmt|[+-]\d{2}:?\d{2})?$/i, "")
  .trim();

/**
 * Which way round numeric dates in a column are written: day first if any has a "month" over
 * 12 and none has a day over 12 in the second place. US month/day/year otherwise.
 */
export function dateOrder(values: string[]): DateOrder {
  let dmy = 0, mdy = 0;
  for (const v of values) {
    const p = numericParts(stripTime(v.trim()));
    if (!p) continue;
    if (p[0] > 12) dmy++;
    if (p[1] > 12) mdy++;
  }
  return dmy > 0 && mdy === 0 ? "dmy" : "mdy";
}

export type Parsed<T> = { value: T; note?: string } | { error: string } | null;

/**
 * A date as YYYY-MM-DD. Workbook date cells convert exactly; text can be 2023-07-15,
 * 7/15/2023, 7/15/23, 15/7/2023 (with `order` "dmy"), Jul 15, 2023, 15-Jul-23, 20230715, or a
 * spreadsheet date number like 45122. A time after the date is ignored. Null when blank.
 */
export function parseDate(c: Cell | undefined, order: DateOrder, today: string, date1904 = false): Parsed<string> {
  const raw = cellText(c);
  if (!raw) return null;
  if (isSheetError(raw)) return { error: `The spreadsheet shows ${raw} instead of a date.` };
  if (c?.n !== undefined && c.date) {
    const d = serialDate(c.n, date1904);
    if (d) return { value: d };
  }
  // A date number in a cell not formatted as a date (45122 is Jul 15, 2023).
  if (c?.n !== undefined && !c.date && /^\d{5}(\.\d+)?$/.test(raw)) {
    const d = serialDate(c.n, date1904);
    if (d && d >= "1950-01-01" && d <= today) return { value: d, note: `Read the spreadsheet date number ${raw} as a date.` };
  }
  if (c?.date && isDateString(raw)) return { value: raw };
  const s = stripTime(raw);
  let m: RegExpExecArray | null;
  const bad = { error: `"${raw}" isn't a date Caliber can read. Write it like 7/15/2023.` };
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) {
    const d = ymd(Number(m[1]), Number(m[2]), Number(m[3]));
    return d ? { value: d } : bad;
  }
  const p = numericParts(s);
  if (p) {
    const [a, b, y] = p;
    const year = y.length === 2 ? fullYear(Number(y), today) : Number(y);
    const [mo, da] = order === "dmy" ? [b, a] : [a, b];
    const d = ymd(year, mo, da);
    if (!d) {
      const other = ymd(year, order === "dmy" ? a : b, order === "dmy" ? b : a);
      return other
        ? { error: `"${raw}" doesn't fit the ${order === "dmy" ? "day/month/year" : "month/day/year"} order of the other dates in this column.` }
        : bad;
    }
    return y.length === 2 ? { value: d, note: `Read the two-digit year in "${raw}" as ${year}.` } : { value: d };
  }
  if ((m = /^(19|20)(\d{2})(\d{2})(\d{2})$/.exec(s))) {
    const d = ymd(Number(m[1] + m[2]), Number(m[3]), Number(m[4]));
    return d ? { value: d } : bad;
  }
  // Month names: "Jul 15, 2023", "July 15th 2023", "15 Jul 2023", "15-Jul-23", "Jul-15-2023".
  const words = s.replace(/(\d)(st|nd|rd|th)\b/gi, "$1").split(/[\s,/.-]+/).filter(Boolean);
  if (words.length === 3) {
    let mo = 0, da = 0, yr = "";
    if (monthOf(words[0]) && /^\d{1,2}$/.test(words[1]) && /^(\d{2}|\d{4})$/.test(words[2])) [mo, da, yr] = [monthOf(words[0]), Number(words[1]), words[2]];
    else if (/^\d{1,2}$/.test(words[0]) && monthOf(words[1]) && /^(\d{2}|\d{4})$/.test(words[2])) [mo, da, yr] = [monthOf(words[1]), Number(words[0]), words[2]];
    else if (/^\d{4}$/.test(words[0]) && monthOf(words[1]) && /^\d{1,2}$/.test(words[2])) [mo, da, yr] = [monthOf(words[1]), Number(words[2]), words[0]];
    if (mo) {
      const year = yr.length === 2 ? fullYear(Number(yr), today) : Number(yr);
      const d = ymd(year, mo, da);
      if (!d) return bad;
      return yr.length === 2 ? { value: d, note: `Read the two-digit year in "${raw}" as ${year}.` } : { value: d };
    }
  }
  // A spreadsheet date number saved as text.
  if (/^\d{5}$/.test(s)) {
    const d = serialDate(Number(s), date1904);
    if (d && d >= "1950-01-01" && d <= today) return { value: d, note: `Read the spreadsheet date number ${s} as a date.` };
  }
  return bad;
}

/** Whole cents from text: "$1,234.56", "1234.5", "12.345" (rounds to 12.35), "1.234,56". */
function textCents(s: string): number | null | undefined {
  let t = s.replace(/\s|us\$|usd|\$/gi, "");
  if (t === "" || /^[-–—]+$/.test(t)) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  const m = /^(\d*)(?:\.(\d+))?$/.exec(t);
  if (!m || (m[1] === "" && !m[2])) return undefined;
  const whole = Number(m[1] || "0");
  const frac = (m[2] ?? "").padEnd(3, "0");
  let cents = whole * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) cents += 1;
  return Number.isSafeInteger(cents) ? cents : undefined;
}

/** A dollar amount in whole cents (`inCents`: the column already holds cents). Null when blank. */
export function parseMoney(c: Cell | undefined, inCents = false): Parsed<number> {
  const raw = cellText(c);
  if (!raw) return null;
  if (isSheetError(raw)) return { error: `The spreadsheet shows ${raw} instead of an amount.` };
  if (/^\(.*\)$/.test(raw.trim()) || /^[-–]\s*\$?\s*\d/.test(raw.trim()) || (c?.n ?? 0) < 0) return { error: `"${raw}" is below zero.` };
  let cents: number | null | undefined;
  if (c?.n !== undefined && !c.date) {
    cents = inCents ? c.n : Math.round(Number((c.n * 100).toFixed(6)));
    if (inCents && cents !== undefined && !Number.isInteger(cents)) cents = undefined;
  } else if (inCents) {
    const t = raw.replace(/,/g, "");
    cents = /^\d+$/.test(t) ? Number(t) : undefined;
  } else {
    cents = textCents(raw);
  }
  if (cents === null) return null;
  if (cents === undefined) return { error: `"${raw}" isn't an amount Caliber can read. Write it like 24.99.` };
  if (cents > 100_000_000) return { error: `"${raw}" is more than $1,000,000.` };
  return { value: cents };
}

/** A whole number such as a quantity: "12", "1,200", "3 ea", 2.0. Null when blank. */
export function parseWhole(c: Cell | undefined, max: number): Parsed<number> {
  const raw = cellText(c);
  if (!raw) return null;
  if (isSheetError(raw)) return { error: `The spreadsheet shows ${raw} instead of a number.` };
  let n: number;
  if (c?.n !== undefined && !c.date) n = c.n;
  else {
    const t = raw.replace(/,/g, "").replace(/\s*(ea|each|pcs?|pieces?|units?|qty|rounds?|rds|boxes|box|bx)\.?$/i, "");
    if (!/^-?\d+(\.0+)?$/.test(t)) return { error: `"${raw}" isn't a whole number.` };
    n = Number(t);
  }
  if (n < 0) return { error: `"${raw}" is below zero.` };
  if (!Number.isInteger(n)) return { error: `"${raw}" isn't a whole number.` };
  if (n > max) return { error: `"${raw}" is more than ${max.toLocaleString("en-US")}.` };
  return { value: n };
}

/** GS1 check digit (UPC, EAN, GTIN): the last digit matches the others. */
export function gtinValid(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(digits[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/**
 * A UPC: digits only. An 11-digit code whose check digit works is a 12-digit UPC that lost its leading zero.
 * Codes that look mistyped are kept as written, with a note to check them.
 */
export function parseUpc(c: Cell | undefined): Parsed<string> {
  const raw = cellText(c);
  if (!raw) return null;
  if (isSheetError(raw)) return { error: `The spreadsheet shows ${raw} instead of a UPC.` };
  if (isScientific(raw)) return { error: `The spreadsheet turned this UPC into ${raw}, and its digits are lost. Type it again in the file (format the column as Text first), or leave it blank.` };
  const d = raw.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(d)) return { error: `"${raw}" isn't a UPC: a UPC is 6 to 14 digits.` };
  if (d.length === 11 && gtinValid(`0${d}`)) return { value: `0${d}`, note: "Put back the leading 0 the spreadsheet dropped from the UPC." };
  if (d.length < 6 || d.length > 14) return { error: `"${raw}" isn't a UPC: a UPC is 6 to 14 digits.` };
  if (d.length === 11) return { value: d, note: `Check UPC ${d} against the barcode: it has 11 digits, and a UPC has 12.` };
  if (d.length >= 12 && !gtinValid(d)) return { value: d, note: `Check UPC ${d} against the barcode: its last digit doesn't fit the others, so it may have a typo.` };
  return { value: d };
}

/** A serial number exactly as written, refusing ones a spreadsheet has damaged. */
export function parseSerial(c: Cell | undefined): Parsed<string> {
  const raw = cellText(c);
  if (!raw) return null;
  if (isSheetError(raw)) return { error: `The spreadsheet shows ${raw} instead of a serial number.` };
  if (c?.date) return { error: dateDamage(raw, "serial number") };
  if (isScientific(raw) && c?.n === undefined) {
    return { error: `The spreadsheet turned this serial number into ${raw}, and its digits are lost. Type it again in the file (format the column as Text first).` };
  }
  if (c?.n !== undefined) {
    if (!Number.isInteger(c.n) || Math.abs(c.n) >= 1e15) {
      return { error: `This serial number is stored as a number in the spreadsheet, which has changed it to ${raw}. Type it again in the file (format the column as Text first).` };
    }
    if (!c.pad) return { value: raw, note: "This serial number is stored as a number in the spreadsheet, so check it didn't lose leading zeros." };
  }
  return { value: raw };
}

/** What to say when a spreadsheet turned a value into a date ("3-15" becomes March 15). */
export const dateDamage = (raw: string, what: string) =>
  `The spreadsheet turned this ${what} into a date (${raw}). Type it again in the file (format the column as Text first).`;

/** The serial counts as "no serial number" (NSN, None...). */
export const isNoSerial = (serial: string) => NO_SERIAL.includes(serial.trim().toUpperCase());

/** A license number written anywhere in a value: "1-23-456-78-9A-12345", "123456789A12345", or the short "1-23-45678". */
export function findLicense(s: string): string | null {
  const m = /(?:^|[^0-9A-Z])(\d[\s-]?\d{2}[\s-]?[0-9A-Z]{3}[\s-]?\d{2}[\s-]?[0-9A-Z]{2}[\s-]?\d{5}|\d[\s-]?\d{2}[\s-]?\d{5})(?![0-9A-Z])/i.exec(s.toUpperCase());
  return m ? m[1].replace(/\s/g, "") : null;
}

/** Text that is only a license number (and maybe the word FFL). */
export function onlyLicense(s: string): string | null {
  const t = s.replace(/\b(ffl|license|lic|no|number|#|:)\b\.?/gi, " ").replace(/[#:]/g, " ").trim();
  const found = findLicense(t);
  return found && t.replace(/[\s-]/g, "").toUpperCase() === found.replace(/-/g, "") ? found : null;
}

/** A five-digit ZIP that lost its leading zero in a spreadsheet (2134 for 02134), put right. */
export function fixZip(z: string): { zip: string; fixed: boolean } {
  const t = z.trim();
  if (/^\d{4}$/.test(t)) return { zip: `0${t}`, fixed: true };
  if (/^\d{8}$/.test(t)) return { zip: `0${t.slice(0, 4)}-${t.slice(4)}`, fixed: true };
  if (/^\d{9}$/.test(t)) return { zip: `${t.slice(0, 5)}-${t.slice(5)}`, fixed: false };
  if (/^\d{4}-\d{4}$/.test(t)) return { zip: `0${t}`, fixed: true };
  return { zip: t, fixed: false };
}

// Choices for whole columns: the firearm type, kind of item, condition, and whether it's still here.

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const TYPE_WORDS: [RegExp, string][] = [
  [/^(sbr|short barrel(ed)? rifle)$/, "Short-barreled rifle"],
  [/^(sbs|short barrel(ed)? shotgun)$/, "Short-barreled shotgun"],
  [/^(aow|any other weapon)$/, "Any other weapon"],
  [/^(dd|destructive device)$/, "Destructive device"],
  [/^(mg|machine ?gun|machinegun|full auto)$/, "Machine gun"],
  [/^(silencer|suppressor|can)$/, "Silencer"],
  [/^(pistol|pistols|pist|pst|semi auto pistol|semi automatic pistol|semiauto pistol|pistol semi auto|pistol semi automatic|auto pistol)$/, "Pistol"],
  [/^(revolver|revolvers|rev|rvl)$/, "Revolver"],
  [/^(rifle|rifles|rif|rfl|semi auto rifle|semi automatic rifle|bolt action rifle|bolt rifle|lever action rifle|lever rifle|single shot rifle|pump rifle|rifle bolt|rifle semi auto|rifle lever)$/, "Rifle"],
  [/^(shotgun|shotguns|shot gun|sg|shtg|pump shotgun|semi auto shotgun|semi automatic shotgun|over under|over under shotgun|o u|side by side|side by side shotgun|single shot shotgun|break action shotgun|shotgun pump|shotgun semi auto)$/, "Shotgun"],
  [/^(receiver|receivers|rcvr|rec|lower|lower receiver|stripped lower|ar lower|frame receiver|receiver frame)$/, "Receiver"],
  [/^(frame|frames|pistol frame)$/, "Frame"],
  [/^(derringer|derringers)$/, "Derringer"],
  [/^(pistol grip firearm|pgf|pistol grip shotgun)$/, "Pistol grip firearm"],
  [/^(combination gun|combo gun|combination)$/, "Combination gun"],
];

/** The type as ATF lists it, for the common ways it's written ("PISTOL", "Semi-Auto Pistol", "SBR"). Anything else stays as written. */
export function suggestType(value: string): string {
  const v = value.replace(/\s+/g, " ").trim();
  const n = norm(v);
  const exact = FIREARM_TYPES.find((t) => norm(t) === n);
  if (exact) return exact;
  for (const [re, type] of TYPE_WORDS) if (re.test(n)) return type;
  return v;
}

// Checked in order: a category naming another kind wins over gun words ("Rifle Scopes" are optics).
const KIND_WORDS: [RegExp, ItemKind][] = [
  [/\b(air ?guns?|air ?rifles?|air ?pistols?|airsoft|bb guns?|pellets?|paintball)\b/, "other"],
  [/\b(ammo|ammunition|ammunitions|cartridges?|rounds?|shells?|shotshells?|rimfire|centerfire|reloading|bullets?|brass|primers?|powder)\b/, "ammunition"],
  [/\b(optics?|scopes?|riflescopes?|red ?dots?|reflex|sights?|binoculars?|bino|rangefinders?|spotting|lasers?|thermal|night vision|nv|mounts?|rings?)\b/, "optic"],
  [/\b(parts?|magazines?|mags?|barrels?|triggers?|slides?|springs?|stocks?|grips?|handguards?|uppers?|bcgs?|bolt carrier|components?|small parts)\b/, "part"],
  [/\b(apparel|clothing|clothes|shirts?|t shirts?|tees?|hats?|caps?|hoodies?|jackets?|vests?|gloves?|boots?|socks?|pants?)\b/, "apparel"],
  [/\b(accessor(y|ies)|holsters?|cases?|bags?|safes?|cleaning|cleaners?|lubes?|oils?|targets?|slings?|lights?|flashlights?|knives?|knife|hearing|eye protection|ear protection|muffs?|plugs?|glasses|gifts?|storage|locks?)\b/, "accessory"],
  [/\b(firearms?|guns?|handguns?|pistols?|revolvers?|rifles?|shotguns?|long ?guns?|receivers?|lowers?|nfa|suppressors?|silencers?)\b/, "firearm"],
];

/** The kind of item for a category like "Handgun Ammo" or "Holsters". Unknown categories get `fallback`. */
export function suggestKind(value: string, fallback: ItemKind): ItemKind {
  const n = norm(value);
  if (!n) return fallback;
  const exact = (["firearm", "ammunition", "optic", "part", "accessory", "apparel", "other"] as ItemKind[]).find((k) => n === k || n === `${k}s`);
  if (exact) return exact;
  for (const [re, kind] of KIND_WORDS) if (re.test(n)) return kind;
  return fallback;
}

/** New or used, from "NIB", "Used", "Pre-owned", "LNIB" (like new: used), "Excellent"... Blank gets `fallback`. */
export function suggestCondition(value: string, fallback: "new" | "used"): "new" | "used" {
  const n = norm(value);
  if (!n) return fallback;
  if (/^(n|new|nib|new in box|brand new|factory new|new old stock|nos|unfired new)$/.test(n)) return "new";
  if (/\b(used|u|pre ?owned|preowned|lnib|like new|consign(ed|ment)?|trade ?in|excellent|very good|good|fair|poor|refurb(ished)?|demo|rental|police trade|surplus|second ?hand|antique|collectible)\b/.test(n)) return "used";
  return fallback;
}

export type Presence = "here" | "gone";

// Gone, or not here yet (ordered but not received): either way, not on hand to bring forward.
const GONE_WORDS = /\b(sold|disposed?|disposition|transferred|transfer out|gone|shipped|delivered|returned|lost|stolen|destroyed|deleted|removed|closed|out|picked up|completed?|inactive|archived|voided?|on order|ordered|incoming|back ?order(ed)?|in transit|expected)\b/;

/**
 * Whether a status like "In stock", "Sold" or "Transferred" means the firearm is still here.
 * Yes and No follow the column's name: "Sold? Yes" is gone, "In stock? No" is gone. Unknown words count as here.
 */
export function suggestPresence(value: string, header = ""): Presence {
  const n = norm(value);
  const h = norm(header);
  if (/^(y|yes|true|x|1)$/.test(n)) return GONE_WORDS.test(h) ? "gone" : "here";
  if (/^(n|no|false|0)$/.test(n)) return GONE_WORDS.test(h) ? "here" : "gone";
  if (GONE_WORDS.test(n) && !/\b(in stock|on hand|available)\b/.test(n)) return "gone";
  return "here";
}

/** A yes/true cell (for a column like "Archived"). */
export const isYes = (s: string) => /^(y|yes|true|1|x|archived)$/i.test(s.trim());
