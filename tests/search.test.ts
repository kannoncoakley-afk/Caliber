import { describe, expect, it } from "vitest";
import {
  SEARCH_COLUMNS, SHORTCUTS, isExactCode, matchShortcuts, parseQuery, rankRows, recordHref, searchHref,
  sectionFilters, singleExactHit, type Query, type Section, type SectionResult,
} from "@/lib/search";

const q = (s: string) => parseQuery(s) as Query;

/**
 * A small stand-in for how PostgREST reads an "or" filter: conditions split at commas outside
 * brackets, each column.operator.value with the value running to the next comma. Used to check
 * that every filter reads unambiguously and picks the right rows.
 */
type Row = Record<string, unknown>;
function conditions(filter: string): string[] {
  const out: string[] = []; let depth = 0, cur = "";
  for (const ch of filter) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}
function passes(row: Row, filter: string): boolean {
  return conditions(filter).some((c) => {
    const m = /^([a-z_0-9]+)\.(ilike|eq)\.(.*)$/.exec(c);
    if (!m) throw new Error(`unreadable condition ${c}`);
    const [, col, op, val] = m;
    const v = row[col];
    if (v === null || v === undefined) return false;
    if (op === "eq") return String(v) === val;
    const re = new RegExp(`^${val.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "is");
    return re.test(String(v));
  });
}
const matches = (section: Section, rows: Row[], s: string) => {
  const f = sectionFilters(section, q(s));
  return f ? rows.filter((r) => f.every((x) => passes(r, x))) : [];
};

describe("reading the search box", () => {
  it("cleans what was typed down to safe characters", () => {
    expect(q("  Glock 19  ").words.map((w) => w.text)).toEqual(["Glock", "19"]);
    expect(q("O'Brien").words[0].text).toBe("O'Brien");
    expect(q("Smith & Wesson").words.map((w) => w.text)).toEqual(["Smith", "Wesson"]);
    expect(q("S&W M&P").words.map((w) => w.text)).toEqual(["S&W", "M&P"]);
    expect(q("john@example.com").words.map((w) => w.text)).toEqual(["john", "example.com"]);
    expect(q("glock, 19").text).toBe("glock 19");
    expect(parseQuery("")).toBeNull();
    expect(parseQuery("   ")).toBeNull();
    expect(parseQuery("#")).toBeNull();
    expect(parseQuery("%%%")).toBeNull();
    expect(parseQuery(null)).toBeNull();
  });

  it("drops repeated words and keeps at most five", () => {
    expect(q("glock GLOCK Glock").words).toHaveLength(1);
    expect(q("a1 b2 c3 d4 e5 f6 g7").words.map((w) => w.text)).toEqual(["a1", "b2", "c3", "d4", "e5"]);
  });

  it("reads #57 as a record number only", () => {
    expect(q("#57")).toEqual({ text: "#57", words: [], number: 57, numberOnly: true, code: null });
    expect(q("# 0057")).toMatchObject({ text: "#57", number: 57, numberOnly: true });
  });

  it("reads a bare number as a record number and as text", () => {
    expect(q("57")).toMatchObject({ number: 57, numberOnly: false, code: null });
    expect(q("57").words).toEqual([{ text: "57", phone: null }]);
    expect(q("1234")).toMatchObject({ number: 1234, code: null });
    expect(q("1234").words[0].phone).toBe("1234");
    expect(q("1234567890").number).toBeNull(); // too long for a record number
  });

  it("finds phone numbers however they are typed", () => {
    for (const typed of ["(515) 555-1234", "515-555-1234", "515.555.1234", "5155551234", "+1 515 555 1234", "515 555 1234"]) {
      const words = q(typed).words;
      expect(words, typed).toHaveLength(1);
      expect(words[0].phone, typed).toMatch(/^1?5155551234$/);
    }
    expect(q("555-1234").words[0].phone).toBe("5551234");
    expect(q("555 1234").words[0].phone).toBe("5551234");
    expect(q("Smith 1234").words).toEqual([{ text: "Smith", phone: null }, { text: "1234", phone: "1234" }]);
  });

  it("doesn't take calibers or short numbers for phone numbers", () => {
    expect(q("30-06").words[0].phone).toBeNull();
    expect(q(".30-06").words[0].phone).toBeNull();
    expect(q("5.56").words[0].phone).toBeNull();
    expect(q("19").words[0].phone).toBeNull();
    expect(q("92612999897543581234").words[0].phone).toBeNull(); // a long tracking number
  });

  it("treats one unbroken code with a digit in it as a possible scan", () => {
    expect(q("1Z999AA10123456784").code).toBe("1Z999AA10123456784");
    expect(q("012345678905").code).toBe("012345678905");
    expect(q("ABC-12345").code).toBe("ABC-12345");
    expect(q("G19").code).toBeNull(); // too short to open on its own
    expect(q("Glock").code).toBeNull(); // no digit
    expect(q("Glock 19 Gen5").code).toBeNull(); // more than one word
  });
});

describe("what each section searches", () => {
  it("keeps every filter readable whatever is typed", () => {
    const nasty = ["a,b", "a)b(c", 'x"y', "100%", "a*b", "x:y", "a\\b", "_x_", "a.b.c", "it's", "x/y", "--", "# 1", "(515) 555-1234",
      "Ünïcödé", "ilike.*", "name.eq.1", "or=(a,b)", "1Z 999 AA1"];
    for (const s of nasty) {
      const parsed = parseQuery(s);
      if (!parsed) continue;
      for (const section of ["transfers", "tickets", "inventory", "book"] as Section[]) {
        for (const f of sectionFilters(section, parsed) ?? []) {
          for (const c of conditions(f)) {
            expect(c, s).toMatch(/^[a-z_0-9]+\.(ilike\.\*[^,()"*%\\_:]*\*|eq\.\d+)$/u);
          }
        }
      }
    }
  });

  it("needs every word somewhere in the record", () => {
    const rows = [
      { id: 1, number: 1, customer_name: "John Smith", customer_phone: "+15155551234", item_description: "Glock 19" },
      { id: 2, number: 2, customer_name: "Jane Smith", customer_phone: "+15155559876", item_description: "Sig P365" },
      { id: 3, number: 3, customer_name: "John Doe", customer_phone: "+13195551234", item_description: "Ruger 10/22" },
    ];
    expect(matches("transfers", rows, "smith").map((r) => r.id)).toEqual([1, 2]);
    expect(matches("transfers", rows, "john smith").map((r) => r.id)).toEqual([1]);
    expect(matches("transfers", rows, "smith john").map((r) => r.id)).toEqual([1]);
    expect(matches("transfers", rows, "smith glock").map((r) => r.id)).toEqual([1]);
    expect(matches("transfers", rows, "Smith 1234").map((r) => r.id)).toEqual([1]);
    expect(matches("transfers", rows, "1234").map((r) => r.id)).toEqual([1, 3]);
    expect(matches("transfers", rows, "(515) 555-1234").map((r) => r.id)).toEqual([1]);
    expect(matches("transfers", rows, "515-555-9876").map((r) => r.id)).toEqual([2]);
    expect(matches("transfers", rows, "10/22").map((r) => r.id)).toEqual([3]);
    expect(matches("transfers", rows, "#2").map((r) => r.id)).toEqual([2]);
    expect(matches("transfers", rows, "3").map((r) => r.id)).toEqual([2, 3]); // #3, and the 3 in P365
    expect(matches("transfers", rows, "nobody").map((r) => r.id)).toEqual([]);
  });

  it("matches phone digits only where there are phone numbers", () => {
    const items = [{ id: 1, name: "Box", upc: "015155551234" }];
    expect(sectionFilters("inventory", q("515-555-1234"))!.join()).not.toContain("customer_phone");
    expect(matches("inventory", items, "515-555-1234")).toEqual([]);
    expect(matches("inventory", items, "5155551234").map((r) => r.id)).toEqual([1]); // typed plainly, it's also text
  });

  it("searches record numbers only where records are numbered", () => {
    expect(sectionFilters("inventory", q("#57"))).toBeNull();
    expect(sectionFilters("book", q("#57"))).toEqual(["number.eq.57"]);
    expect(sectionFilters("transfers", q("57"))![0]).toContain("number.eq.57");
    expect(sectionFilters("inventory", q("57"))![0]).not.toContain("number");
  });

  it("finds firearms in the bound book by serial, maker, model, people and licenses", () => {
    const lines = [
      { id: 1, number: 10, serial: "ABC123", manufacturer: "Glock", model: "19", acquired_from_name: "Lipsey's", acquired_from_license: "5-72-019-01-2B-12345", disposed_to_name: null },
      { id: 2, number: 11, serial: "XYZ789", manufacturer: "Ruger", model: "10/22", acquired_from_name: "Pat Jones", acquired_from_license: null, disposed_to_name: "John Smith" },
    ];
    expect(matches("book", lines, "abc123").map((r) => r.id)).toEqual([1]);
    expect(matches("book", lines, "lipsey's").map((r) => r.id)).toEqual([1]);
    expect(matches("book", lines, "5-72-019").map((r) => r.id)).toEqual([1]);
    expect(matches("book", lines, "smith").map((r) => r.id)).toEqual([2]);
    expect(matches("book", lines, "#11").map((r) => r.id)).toEqual([2]);
  });

  it("leaves costs and notes out", () => {
    for (const cols of Object.values(SEARCH_COLUMNS)) {
      expect(cols.some((c) => /cost|notes?$/.test(c))).toBe(false);
    }
  });
});

describe("exact matches", () => {
  it("knows a scanned serial, UPC, SKU or tracking number", () => {
    expect(isExactCode({ serial: "abc12345" }, q("ABC12345"))).toBe(true);
    expect(isExactCode({ upc: "012345678905" }, q("012345678905"))).toBe(true);
    expect(isExactCode({ sku: "GLK-19-G5" }, q("glk-19-g5"))).toBe(true);
    expect(isExactCode({ tracking: "1Z 999 AA1 0123 4567 84" }, q("1Z999AA10123456784"))).toBe(true);
    expect(isExactCode({ serial: "ABC123456" }, q("ABC12345"))).toBe(false);
    expect(isExactCode({ serial: "ABC12345" }, q("ABC 12345"))).toBe(false); // two words: not a scan
  });

  it("puts exact matches first, then the record number, then the rest in order", () => {
    const rows = [
      { id: "a", number: 9, serial: "X57001" },
      { id: "b", number: 57, serial: null },
      { id: "c", number: 3, serial: "57" },
    ];
    expect(rankRows(rows, q("57")).map((r) => r.id)).toEqual(["b", "a", "c"]);
    expect(rankRows(rows, q("X57001")).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("opens the record when one scan matches exactly one thing", () => {
    const res = (rows: { id: string; serial?: string }[], count = rows.length, section: Section = "inventory"): SectionResult =>
      ({ section, rows, count });
    const scan = q("ABC12345");
    expect(singleExactHit([res([{ id: "i1", serial: "ABC12345" }, { id: "i2", serial: "ABC123456" }])], scan)).toEqual({ section: "inventory", id: "i1" });
    // In inventory and the bound book: two records, so the list is shown.
    expect(singleExactHit([res([{ id: "i1", serial: "ABC12345" }]), res([{ id: "b1", serial: "abc12345" }], 1, "book")], scan)).toBeNull();
    // Not every match was fetched: another exact match could be among the rest.
    expect(singleExactHit([res([{ id: "i1", serial: "ABC12345" }], 40)], scan)).toBeNull();
    // A section that couldn't be searched might hold one too.
    expect(singleExactHit([res([{ id: "i1", serial: "ABC12345" }]), { section: "book", rows: [], count: 0, error: true }], scan)).toBeNull();
    // Words and record numbers never open anything on their own.
    expect(singleExactHit([res([{ id: "i1", serial: "SMITH" }])], q("smith"))).toBeNull();
    expect(singleExactHit([res([{ id: "t1" }], 1, "transfers")], q("#57"))).toBeNull();
  });
});

describe("links", () => {
  it("opens each kind of record where it lives", () => {
    expect(recordHref("transfers", "T", "S")).toBe("/dashboard?store=S&t=T");
    expect(recordHref("tickets", "T", "S")).toBe("/dashboard/tickets/T?store=S");
    expect(recordHref("inventory", "I", "S")).toBe("/dashboard/inventory/I?store=S");
    expect(recordHref("book", "B", "S")).toBe("/dashboard/book/B?store=S");
  });

  it("builds search links with the words encoded", () => {
    expect(searchHref("S", "Smith & Wesson")).toBe("/dashboard/search?store=S&q=Smith+%26+Wesson");
    expect(searchHref("S", "#57", { in: "book", page: 2 })).toBe("/dashboard/search?store=S&q=%2357&in=book&page=2");
    expect(searchHref("S", "x", { page: 1 })).toBe("/dashboard/search?store=S&q=x");
  });
});

describe("pages to go to", () => {
  const all = { manager: true, update4: true, book: true };
  const labels = (s: string, ctx = all) => matchShortcuts(parseQuery(s), ctx).map((x) => x.label);

  it("finds pages by name or by what people call them", () => {
    expect(labels("team")).toEqual(["Team"]);
    expect(labels("invite")).toEqual(["Team"]);
    expect(labels("2fa")).toEqual(["Security"]);
    expect(labels("password")).toEqual(["Security"]);
    expect(labels("new tick")).toEqual(["New service ticket"]);
    expect(labels("a&d")).toContain("Bound book");
    expect(labels("hours")).toEqual(["Settings"]);
    expect(labels("import")).toEqual(["Import from a spreadsheet"]);
  });

  it("lists pages named in the search before pages it only describes", () => {
    const book = labels("book");
    expect(book.slice(0, 3)).toEqual(["Bound book", "New bound book line", "Print the bound book"]);
    expect(book).toContain("New transfer"); // "book a transfer"
  });

  it("offers only pages this person can open", () => {
    const clerk = { manager: false, update4: true, book: true };
    expect(labels("reports", clerk)).toEqual([]);
    expect(labels("import", clerk)).toEqual([]);
    expect(labels("tickets", { manager: true, update4: false, book: false })).toEqual([]);
    expect(labels("book", { manager: true, update4: true, book: false })).toEqual(["New transfer", "Settings"]); // booking page
    expect(matchShortcuts(null, clerk).map((s) => s.label)).not.toContain("Reports");
    expect(matchShortcuts(null, all)).toHaveLength(SHORTCUTS.length);
  });

  it("stays out of the way for numbers, phone numbers, codes and single letters", () => {
    expect(labels("57")).toEqual([]);
    expect(labels("#57")).toEqual([]);
    expect(labels("555-1234")).toEqual([]);
    expect(labels("ABC12345")).toEqual([]);
    expect(labels("s")).toEqual([]);
    expect(labels("glock")).toEqual([]);
  });

  it("points every page at a real path", () => {
    for (const s of SHORTCUTS) expect(s.path).toMatch(/^\/dashboard(\/[a-z]+)*$/);
  });
});
