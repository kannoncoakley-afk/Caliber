/**
 * "Find anything": one search box for the whole store. It looks through transfers, service
 * tickets, inventory and the bound book, and offers the pages that match ("team", "new ticket").
 * Pure helpers, tested in tests/search.test.ts; the queries run in src/lib/search-data.ts.
 */
import { safeSearch } from "@/lib/book";
import { normalizeTracking } from "@/lib/phone";

export const SECTIONS = ["transfers", "tickets", "inventory", "book"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, string> = {
  transfers: "Transfers",
  tickets: "Service tickets",
  inventory: "Inventory",
  book: "Bound book",
};

/** One word of a search. Every word must appear somewhere in a record. */
export interface Word {
  /** The word as typed, cleaned (see safeSearch). */
  text: string;
  /** Its digits, when the word is a phone number or part of one ("555-1234"): matched against phone numbers. */
  phone: string | null;
}

export interface Query {
  /** The search, cleaned: shown back to the person and used in links. */
  text: string;
  words: Word[];
  /** The search is a record number: a transfer, ticket or bound book line ("57"). */
  number: number | null;
  /** "#57": only record numbers. */
  numberOnly: boolean;
  /** One unbroken code with a digit in it (a barcode, serial, SKU or tracking number): an exact match opens the record. */
  code: string | null;
}

/** Digits, spaces and the punctuation people type in phone numbers: "(515) 555-1234", "+1 515.555.1234". */
const PHONEISH = /^[\d\s().+-]+$/;
const digitsOf = (s: string) => s.replace(/\D/g, "");
const MAX_WORDS = 5;

/**
 * The digits to look for in phone numbers: four or more typed plainly ("1234", the last four),
 * or seven or more with punctuation ("555-1234"). A caliber like 30-06 isn't a phone number.
 */
function phoneDigits(s: string): string | null {
  if (!PHONEISH.test(s)) return null;
  const d = digitsOf(s);
  if (d.length > 15) return null;
  return (/^\d+$/.test(s) && d.length >= 4) || d.length >= 7 ? d : null;
}

/**
 * Reads what was typed into the search box. Null when there is nothing to search for.
 * Everything that reaches the database is cleaned to letters, digits, spaces and . - / & ',
 * so a search can't change the shape of the query (see safeSearch).
 */
export function parseQuery(raw: string | null | undefined): Query | null {
  const input = String(raw ?? "").slice(0, 200).trim();
  const hash = /^#\s*(\d{1,9})$/.exec(input);
  if (hash) {
    const n = Number(hash[1]);
    return { text: `#${n}`, words: [], number: n, numberOnly: true, code: null };
  }
  const text = safeSearch(input);
  if (!text) return null;
  const code = !/\s/.test(text) && text.length >= 5 && /\d/.test(text) ? text : null;
  // A whole phone number however it's typed, "(515) 555-1234": one word, found by its digits.
  const phone = /\s/.test(input) ? phoneDigits(input) : null;
  if (phone) return { text, words: [{ text, phone }], number: null, numberOnly: false, code };
  const seen = new Set<string>();
  const words: Word[] = [];
  for (const w of text.split(" ")) {
    if (!/[\p{L}\p{N}]/u.test(w) || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    words.push({ text: w, phone: phoneDigits(w) });
    if (words.length === MAX_WORDS) break;
  }
  if (!words.length) return null;
  const number = words.length === 1 && /^\d{1,9}$/.test(words[0].text) ? Number(words[0].text) : null;
  return { text, words, number, numberOnly: false, code };
}

/** The columns each section searches. Costs and notes are left out on purpose. */
export const SEARCH_COLUMNS: Record<Section, readonly string[]> = {
  transfers: ["customer_name", "customer_email", "item_description", "tracking", "source"],
  tickets: ["customer_name", "customer_email", "item_description", "serial", "work_requested"],
  inventory: ["name", "brand", "model", "sku", "upc", "serial", "caliber", "location"],
  book: ["serial", "manufacturer", "importer", "model", "acquired_from_name", "disposed_to_name", "disposed_4473",
    "acquired_from_license", "disposed_to_license"],
};
const HAS_PHONE: Record<Section, boolean> = { transfers: true, tickets: true, inventory: false, book: false };
const NUMBERED: Record<Section, boolean> = { transfers: true, tickets: true, inventory: false, book: true };

/**
 * PostgREST "or" filters for a section, one per word (PostgREST requires all of them, so every
 * word must match somewhere). Null when the search can't match anything there ("#57" in inventory).
 */
export function sectionFilters(section: Section, q: Query): string[] | null {
  if (q.numberOnly) return NUMBERED[section] && q.number !== null ? [`number.eq.${q.number}`] : null;
  return q.words.map((w) => [
    ...SEARCH_COLUMNS[section].map((c) => `${c}.ilike.*${w.text}*`),
    ...(w.phone && HAS_PHONE[section] ? [`customer_phone.ilike.*${w.phone}*`] : []),
    ...(q.number !== null && NUMBERED[section] ? [`number.eq.${q.number}`] : []),
  ].join(","));
}

/** The fields that identify a record when scanned or typed whole. */
type Codes = { tracking?: string | null; serial?: string | null; upc?: string | null; sku?: string | null };
const same = (a: string | null | undefined, code: string) => !!a && a.trim().toLowerCase() === code.toLowerCase();

/** The record's serial, UPC, SKU or tracking number is exactly the code searched for. */
export function isExactCode(row: Codes, q: Query): boolean {
  const code = q.code;
  if (!code) return false;
  if (row.tracking && normalizeTracking(row.tracking) === normalizeTracking(code)) return true;
  return same(row.serial, code) || same(row.upc, code) || same(row.sku, code);
}

/** How closely a record matches: 0 its code exactly, 1 its record number, 2 anything else. */
export function matchRank(row: Codes & { number?: number }, q: Query): number {
  if (isExactCode(row, q)) return 0;
  if (q.number !== null && row.number === q.number) return 1;
  return 2;
}

/** Exact matches first, otherwise in the order the database gave. */
export function rankRows<T extends Codes & { number?: number }>(rows: T[], q: Query): T[] {
  return rows.map((r, i) => ({ r, i, k: matchRank(r, q) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.r);
}

export interface SectionResult<T = Codes & { id: string }> {
  section: Section;
  rows: T[];
  /** Every match, including those not fetched. */
  count: number;
  error?: boolean;
}

/**
 * A scan or a typed code that matches exactly one record anywhere opens it, like scanning in
 * Inventory. Only when every match was fetched, so no other exact match can be hiding.
 */
export function singleExactHit(results: SectionResult[], q: Query): { section: Section; id: string } | null {
  if (!q.code) return null;
  if (results.some((r) => r.error || r.count > r.rows.length)) return null;
  const hits = results.flatMap((r) => r.rows.filter((row) => isExactCode(row, q)).map((row) => ({ section: r.section, id: row.id })));
  return hits.length === 1 ? hits[0] : null;
}

/** Where each kind of record opens. */
export function recordHref(section: Section, id: string, storeId: string): string {
  switch (section) {
    case "transfers": return `/dashboard?store=${storeId}&t=${id}`;
    case "tickets": return `/dashboard/tickets/${id}?store=${storeId}`;
    case "inventory": return `/dashboard/inventory/${id}?store=${storeId}`;
    case "book": return `/dashboard/book/${id}?store=${storeId}`;
  }
}

/** A link to the search page. */
export function searchHref(storeId: string, q: string, opts: { in?: Section; page?: number } = {}): string {
  const p = new URLSearchParams({ store: storeId, q });
  if (opts.in) p.set("in", opts.in);
  if (opts.page && opts.page > 1) p.set("page", String(opts.page));
  return `/dashboard/search?${p.toString()}`;
}

// Pages -----------------------------------------------------------------------------------

export interface Shortcut {
  label: string;
  /** What it's for, in a few words. */
  hint: string;
  path: string;
  /** Other words people might type for it. */
  words: string;
  manager?: boolean;
  /** Needs database update 0004 (tickets, inventory) or 0006 (bound book). */
  needs?: "update4" | "book";
}

export const SHORTCUTS: Shortcut[] = [
  { label: "Transfer desk", hint: "Transfers coming in and waiting for pickup", path: "/dashboard", words: "desk transfers home pickups orders shipments check in arrivals" },
  { label: "New transfer", hint: "Book a transfer for a customer", path: "/dashboard/new", words: "add book transfer order customer" },
  { label: "Service tickets", hint: "Repairs, gunsmithing, cleaning and installs", path: "/dashboard/tickets", words: "tickets service repairs gunsmithing work jobs shop", needs: "update4" },
  { label: "New service ticket", hint: "Take in a repair or other job", path: "/dashboard/tickets/new", words: "add ticket repair job intake gunsmithing service work", needs: "update4" },
  { label: "Inventory", hint: "Stock, prices and counts", path: "/dashboard/inventory", words: "inventory stock items products count", needs: "update4" },
  { label: "Add an item", hint: "Put something new in inventory", path: "/dashboard/inventory/new", words: "new add item product receive stock inventory", needs: "update4" },
  { label: "Bound book", hint: "Acquisitions and dispositions (A&D)", path: "/dashboard/book", words: "book bound a&d acquisitions dispositions atf record log", needs: "book" },
  { label: "New bound book line", hint: "Log a firearm you received", path: "/dashboard/book/new", words: "new add log firearm gun acquisition receive book line entry a&d", needs: "book" },
  { label: "Print the bound book", hint: "For an ATF inspection or your own copy", path: "/dashboard/book/print", words: "print book inspection atf copy a&d", needs: "book" },
  { label: "Reports", hint: "How the store is doing", path: "/dashboard/reports", words: "reports sales numbers stats money revenue", manager: true },
  { label: "Activity log", hint: "Who did what, and when", path: "/dashboard/activity", words: "activity log history audit who changes", manager: true },
  { label: "Import from a spreadsheet", hint: "Bring in firearms on hand or other stock", path: "/dashboard/import", words: "import spreadsheet excel csv upload switch move bring", manager: true },
  { label: "Team", hint: "Staff, roles and invites", path: "/dashboard/team", words: "team staff employees users invite people roles members" },
  { label: "Settings", hint: "Store details, pickup hours, fees and texts", path: "/dashboard/settings", words: "settings store hours pickup fees texts booking license name address time zone" },
  { label: "Security", hint: "Two-step sign-in and your password", path: "/dashboard/security", words: "security two-step 2fa mfa password sign-in login authenticator" },
];

const tokens = (s: string) => s.toLowerCase().split(/[\s,()]+/).filter(Boolean);

/**
 * The pages a search names: every word starts a word of the page's name or its other words.
 * Pages whose name matches come first. With no search, every page this person can open.
 */
export function matchShortcuts(q: Query | null, ctx: { manager: boolean; update4: boolean; book: boolean }): Shortcut[] {
  const allowed = SHORTCUTS.filter((s) => (!s.manager || ctx.manager) && (s.needs !== "update4" || ctx.update4) && (s.needs !== "book" || ctx.book));
  if (!q) return allowed;
  if (q.numberOnly || q.number !== null || q.code || q.text.length < 2 || q.words.some((w) => w.phone)) return [];
  const words = q.words.map((w) => w.text.toLowerCase());
  const covers = (s: string) => { const have = tokens(s); return words.every((w) => have.some((t) => t.startsWith(w))); };
  return allowed.map((s) => ({ s, rank: covers(s.label) ? 0 : covers(`${s.label} ${s.words}`) ? 1 : 2 }))
    .filter((x) => x.rank < 2).sort((a, b) => a.rank - b.rank).map((x) => x.s);
}
