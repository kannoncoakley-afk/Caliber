import { describe, expect, it } from "vitest";
import {
  asFirstEntered, bookCsvRow, bookTodos, businessDaysBetween, correctionChanges, correctionCsvRows, isHandgunType,
  lateFlags, multipleHandgunSales, nextBusinessDay, openWeekdays, parseDescription, personKey, readDisposition,
  readEntry, safeSearch, searchFilter, type TodoInput,
} from "@/lib/book";
import type { BookCorrection, BookEntry } from "@/lib/types";

// Dec 9, 2026 is a Wednesday. Dec 12 is a Saturday, Dec 13 a Sunday.
const MON_SAT = { mon: ["11:00"], tue: ["11:00"], wed: ["11:00"], thu: ["11:00"], fri: ["11:00"], sat: ["10:00"] };
const OPEN = openWeekdays(MON_SAT);
const TZ = "America/Chicago";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

const entry = (o: Partial<BookEntry> = {}): BookEntry => ({
  id: "e1", store_id: "s1", number: 12, manufacturer: "Glock", importer: null, model: "19", serial: "ABC123",
  type: "Pistol", caliber: "9mm", acquired_on: "2026-12-07", acquired_from_name: "Big Distributor",
  acquired_from_address: null, acquired_from_license: "1-23-456-78-9A-12345", disposed_on: null, disposed_kind: null,
  disposed_to_name: null, disposed_to_address: null, disposed_to_license: null, disposed_4473: null,
  transfer_id: null, ticket_id: null, item_id: null, brought_forward: null, note: null,
  entered_at: "2026-12-07T18:00:00Z", entered_by: "u1", disposed_entered_at: null, disposed_entered_by: null, ...o,
});

describe("business days", () => {
  it("reads the open days from the pickup hours", () => {
    expect(OPEN).toEqual([1, 2, 3, 4, 5, 6]);
    expect(openWeekdays({})).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("skips closed days", () => {
    expect(nextBusinessDay("2026-12-09", OPEN)).toBe("2026-12-10");
    expect(nextBusinessDay("2026-12-12", OPEN)).toBe("2026-12-14"); // Saturday → Monday
    expect(nextBusinessDay("2026-12-11", openWeekdays({ mon: ["9:00"], fri: ["9:00"] }))).toBe("2026-12-14");
  });

  it("counts open days, both ends included", () => {
    expect(businessDaysBetween("2026-12-07", "2026-12-11", OPEN)).toBe(5);
    expect(businessDaysBetween("2026-12-11", "2026-12-07", OPEN)).toBe(5);
    expect(businessDaysBetween("2026-12-12", "2026-12-14", OPEN)).toBe(2); // Sat, (Sun closed), Mon
  });
});

describe("late entries", () => {
  it("allows until the close of the next business day for a receipt", () => {
    const received = { acquired_on: "2026-12-12", brought_forward: null, disposed_on: null, disposed_entered_at: null };
    // Monday Dec 14 at 4pm in Iowa is still on time for a Saturday receipt.
    expect(lateFlags({ ...received, entered_at: "2026-12-14T22:00:00Z" }, TZ, OPEN).acquisition).toBe(false);
    expect(lateFlags({ ...received, entered_at: "2026-12-15T15:00:00Z" }, TZ, OPEN).acquisition).toBe(true);
    // The store's time zone decides the day: 11pm Monday in Iowa is 5am Tuesday UTC.
    expect(lateFlags({ ...received, entered_at: "2026-12-15T05:00:00Z" }, TZ, OPEN).acquisition).toBe(false);
  });

  it("allows 7 days for a disposition", () => {
    const e = { acquired_on: "2026-12-01", entered_at: "2026-12-01T18:00:00Z", brought_forward: null, disposed_on: "2026-12-02" };
    expect(lateFlags({ ...e, disposed_entered_at: "2026-12-09T18:00:00Z" }, TZ, OPEN).disposition).toBe(false);
    expect(lateFlags({ ...e, disposed_entered_at: "2026-12-10T18:00:00Z" }, TZ, OPEN).disposition).toBe(true);
  });

  it("doesn't flag firearms brought forward from a paper book", () => {
    expect(lateFlags({ acquired_on: "2019-05-01", entered_at: "2026-12-09T18:00:00Z", brought_forward: "Page 4, line 2",
      disposed_on: null, disposed_entered_at: null }, TZ, OPEN).acquisition).toBe(false);
  });
});

describe("needs logging", () => {
  const base: TodoInput = {
    storeId: "s1", today: "2026-12-09", tz: TZ, open: OPEN, startedOn: "2026-12-01",
    transfers: [], tickets: [], items: [], entries: [],
  };
  const transfer = (o: Partial<TodoInput["transfers"][number]>) => ({
    id: "t1", number: 1042, status: "arrived" as const, customer_name: "Alma Archer", item_description: "Glock 19",
    arrived_at: "2026-12-07T17:00:00Z", completed_at: null, ...o,
  });

  it("lists an arrived transfer with no line, due the next business day", () => {
    const [t] = bookTodos({ ...base, transfers: [transfer({})] });
    expect(t).toMatchObject({ action: "log", due: "2026-12-08", overdue: true, href: "/dashboard/book/new?store=s1&transfer=t1" });
    expect(t.what).toBe("Transfer #1042: Glock 19 for Alma Archer");
  });

  it("asks for the pickup once a logged transfer is picked up", () => {
    const todos = bookTodos({
      ...base,
      transfers: [transfer({ status: "done", completed_at: "2026-12-08T20:00:00Z" })],
      entries: [{ id: "e1", number: 3, serial: "ABC", manufacturer: "Glock", model: "19", transfer_id: "t1", ticket_id: null, item_id: null, disposed_on: null }],
    });
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({ action: "dispose", due: "2026-12-15", overdue: false, href: "/dashboard/book/e1?store=s1#dispose" });
  });

  it("is done once the line has its disposition", () => {
    expect(bookTodos({
      ...base,
      transfers: [transfer({ status: "done", completed_at: "2026-12-08T20:00:00Z" })],
      entries: [{ id: "e1", number: 3, serial: "ABC", manufacturer: "Glock", model: "19", transfer_id: "t1", ticket_id: null, item_id: null, disposed_on: "2026-12-08" }],
    })).toEqual([]);
  });

  it("brings forward what was on hand before the electronic book, with no deadline", () => {
    const [t] = bookTodos({ ...base, transfers: [transfer({ arrived_at: "2026-11-20T17:00:00Z" })] });
    expect(t.due).toBeNull();
    expect(t.overdue).toBe(false);
    expect(t.why).toMatch(/bring it forward/);
  });

  it("leaves out pickups from before the electronic book", () => {
    expect(bookTodos({ ...base, transfers: [transfer({ status: "done", arrived_at: "2026-11-10T17:00:00Z", completed_at: "2026-11-20T17:00:00Z" })] })).toEqual([]);
  });

  it("lists service firearms kept overnight, but not same-day jobs", () => {
    const ticket = { id: "k1", number: 1001, status: "in_progress" as const, customer_name: "Cal Carter", item_description: "Remington 870",
      is_firearm: true, received_at: "2026-12-08T16:00:00Z", closed_at: null };
    const [t] = bookTodos({ ...base, tickets: [ticket] });
    expect(t).toMatchObject({ action: "log", due: "2026-12-09", overdue: false, href: "/dashboard/book/new?store=s1&ticket=k1" });
    expect(bookTodos({ ...base, tickets: [{ ...ticket, status: "picked_up", closed_at: "2026-12-08T22:00:00Z" }] })).toEqual([]);
    expect(bookTodos({ ...base, tickets: [{ ...ticket, is_firearm: false }] })).toEqual([]);
  });

  it("lists inventory firearms not in the book, matching lines by serial", () => {
    const item = { id: "i1", name: "Sig P365", serial: "sig1", kind: "firearm" as const, quantity: 1, received_on: "2026-12-09",
      archived: false, updated_at: "2026-12-09T15:00:00Z" };
    expect(bookTodos({ ...base, items: [item] })[0]).toMatchObject({ action: "log", due: "2026-12-10" });
    expect(bookTodos({
      ...base, items: [item],
      entries: [{ id: "e9", number: 9, serial: "SIG1", manufacturer: "Sig Sauer", model: "P365", transfer_id: null, ticket_id: null, item_id: null, disposed_on: null }],
    })).toEqual([]);
    // Sold: record who bought it.
    expect(bookTodos({
      ...base, items: [{ ...item, quantity: 0 }],
      entries: [{ id: "e9", number: 9, serial: "SIG1", manufacturer: "Sig Sauer", model: "P365", transfer_id: null, ticket_id: null, item_id: "i1", disposed_on: null }],
    })[0]).toMatchObject({ action: "dispose", due: "2026-12-16" });
  });

  it("puts overdue first", () => {
    const todos = bookTodos({
      ...base,
      transfers: [transfer({ id: "a", number: 1, arrived_at: "2026-12-09T15:00:00Z" }), transfer({ id: "b", number: 2, arrived_at: "2026-12-04T15:00:00Z" })],
    });
    expect(todos.map((t) => t.overdue)).toEqual([true, false]);
  });
});

describe("multiple handgun sales (Form 3310.4)", () => {
  const sale = (number: number, on: string, to: string, type = "Pistol") => ({
    id: `e${number}`, number, manufacturer: "Glock", model: "19", serial: `S${number}`, type,
    disposed_on: on, disposed_kind: "sale" as const, disposed_to_name: to,
  });

  it("knows a handgun", () => {
    expect(["Pistol", "Revolver", "Derringer", "pistols", "Handgun"].every(isHandgunType)).toBe(true);
    expect(["Rifle", "Shotgun", "Pistol grip firearm", "Receiver"].some(isHandgunType)).toBe(false);
  });

  it("matches the same person written differently", () => {
    expect(personKey("John A. Smith")).toBe("john smith");
    expect(personKey("Smith, John")).toBe("john smith");
    expect(personKey("JOHN SMITH JR.")).toBe("john smith");
  });

  it("flags two handguns to one person within five business days", () => {
    const [g] = multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), sale(2, "2026-12-11", "Smith, John", "Revolver")], OPEN);
    expect(g.lines.map((l) => l.number)).toEqual([1, 2]);
    expect(g.due).toBe("2026-12-11");
  });

  it("flags two handguns sold at once", () => {
    expect(multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), sale(2, "2026-12-07", "John Smith")], OPEN)).toHaveLength(1);
  });

  it("ignores long guns, other buyers, licensees, and sales more than five business days apart", () => {
    expect(multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), sale(2, "2026-12-08", "John Smith", "Rifle")], OPEN)).toEqual([]);
    expect(multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), sale(2, "2026-12-08", "Jane Smith")], OPEN)).toEqual([]);
    expect(multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), { ...sale(2, "2026-12-08", "John Smith"), disposed_kind: "licensee" as const }], OPEN)).toEqual([]);
    // Mon Dec 7 to Mon Dec 14 is 7 business days (Mon to Sat, then Mon).
    expect(multipleHandgunSales([sale(1, "2026-12-07", "John Smith"), sale(2, "2026-12-14", "John Smith")], OPEN)).toEqual([]);
  });
});

describe("prefill from a description", () => {
  it.each([
    ["Glock 19 Gen5 9mm", "handgun", { manufacturer: "Glock", model: "19 Gen5", caliber: "9mm", type: "Pistol" }],
    ["S&W M&P9 Shield Plus 9mm", "handgun", { manufacturer: "Smith & Wesson", model: "M&P9 Shield Plus", caliber: "9mm", type: "Pistol" }],
    ["Mossberg 500 12ga shotgun", "long_gun", { manufacturer: "Mossberg", model: "500", caliber: "12 GA", type: "Shotgun" }],
    ["Ruger GP100 .357 Magnum", "handgun", { manufacturer: "Ruger", model: "GP100", caliber: ".357 Magnum", type: "Revolver" }],
    ["Sig P365 XL", "handgun", { manufacturer: "Sig Sauer", model: "P365 XL", caliber: "", type: "Pistol" }],
    ["Henry Big Boy .44 Mag", "long_gun", { manufacturer: "Henry", model: "Big Boy", caliber: ".44 Magnum", type: "Rifle" }],
    ["Used Springfield Armory Hellcat 9mm pistol", null, { manufacturer: "Springfield Armory", model: "Hellcat", caliber: "9mm", type: "Pistol" }],
    ["Aero Precision M4E1 lower", "long_gun", { manufacturer: "Aero Precision", model: "M4E1", caliber: "", type: "Receiver" }],
    ["Tikka T3x 6.5 Creedmoor", "long_gun", { manufacturer: "Tikka", model: "T3x", caliber: "6.5 Creedmoor", type: "Rifle" }],
    ["Brandname Model X", "long_gun", { manufacturer: "Brandname", model: "Model X", caliber: "", type: "Rifle" }],
  ] as const)("%s", (desc, kind, want) => {
    expect(parseDescription(desc, kind)).toEqual(want);
  });
});

describe("reading a new line", () => {
  const good = {
    manufacturer: " Glock ", model: "19", serial: "ABC123", type: "Pistol", caliber: "9mm", acquired_on: "2026-12-08",
    acquired_from_name: "Big Distributor", acquired_from_license: "1-23-456-78-9a-12345",
  };

  it("cleans a good line", () => {
    const r = readEntry(form(good), "2026-12-09");
    expect(r).toEqual({ data: expect.objectContaining({ manufacturer: "Glock", acquired_from_license: "1-23-456-78-9A-12345", acquired_from_address: null, brought_forward: null }) });
  });

  it.each([
    [{ manufacturer: "" }, /manufacturer/],
    [{ serial: "" }, /NSN/],
    [{ acquired_on: "2026-12-10" }, /future/],
    [{ acquired_from_license: "" }, /address, or their license/],
    [{ acquired_from_license: "not valid!" }, /license number/],
  ])("explains %o", (change, msg) => {
    const r = readEntry(form({ ...good, ...change }), "2026-12-09");
    expect("error" in r && r.error).toMatch(msg);
  });

  it("asks where a carried-over firearm is recorded now", () => {
    expect(readEntry(form({ ...good, carried: "on" }), "2026-12-09")).toEqual({ error: expect.stringMatching(/recorded now, such as paper book page/) });
    const r = readEntry(form({ ...good, carried: "on", brought_forward: "Page 12, line 7" }), "2026-12-09");
    expect("data" in r && r.data.brought_forward).toBe("Page 12, line 7");
  });
});

describe("reading a disposition", () => {
  const read = (o: Record<string, string>, numbered = false) => readDisposition(form({ disposed_on: "2026-12-09", ...o }), "2026-12-09", "2026-12-01", numbered);

  it("needs the buyer's address unless the store numbers its 4473s", () => {
    expect(read({ kind: "sale", name: "Dee Dawson" })).toEqual({ error: expect.stringMatching(/address/) });
    expect(read({ kind: "sale", name: "Dee Dawson", form4473: "0042" })).toEqual({ error: expect.stringMatching(/only for stores that number/) });
    expect(read({ kind: "sale", name: "Dee Dawson", form4473: "0042" }, true)).toEqual({
      data: { on: "2026-12-09", kind: "sale", name: "Dee Dawson", address: null, license: null, form4473: "0042" },
    });
  });

  it("needs a licensee's license number", () => {
    expect(read({ kind: "licensee", name: "Other Shop", address: "1 Main St, Town, IA" })).toEqual({ error: "Add their license number." });
  });

  it("writes a theft or loss with the ATF incident number", () => {
    expect(read({ kind: "lost_stolen", incident: "" })).toEqual({ error: expect.stringMatching(/ATF incident number/) });
    expect(read({ kind: "lost_stolen", incident: "IN-2026-123", police_report: "PD 77" })).toEqual({
      data: { on: "2026-12-09", kind: "lost_stolen", name: "Lost or stolen", address: "ATF incident number IN-2026-123; police report PD 77", license: null, form4473: null },
    });
  });

  it("keeps dates between receipt and today", () => {
    expect(read({ kind: "return", name: "Cal Carter", address: "4 Pine St", disposed_on: "2026-11-30" })).toEqual({ error: expect.stringMatching(/before/) });
    expect(read({ kind: "return", name: "Cal Carter", address: "4 Pine St", disposed_on: "2026-12-10" })).toEqual({ error: expect.stringMatching(/future/) });
  });
});

describe("corrections", () => {
  it("sends only what changed, blanks as empty", () => {
    const e = entry({ importer: "Glock Inc", acquired_from_address: "1 Main St\nTown, IA" });
    expect(correctionChanges(e, form({
      manufacturer: "Glock", model: "19 Gen5", importer: " ", acquired_from_license: "1-23-456-78-9a-12345",
      acquired_from_address: "1 Main St\r\nTown, IA",
    }))).toEqual({ model: "19 Gen5", importer: "" });
  });

  it("shows the line as first written", () => {
    const e = entry({ serial: "ABC125", model: "19 Gen5" });
    const cs: BookCorrection[] = [
      { id: 1, store_id: "s1", entry_id: "e1", reason: "typo", before: { serial: "ABC123" }, after: { serial: "ABC124" }, actor: "u1", at: "2026-12-08T00:00:00Z" },
      { id: 2, store_id: "s1", entry_id: "e1", reason: "typo again", before: { serial: "ABC124", model: "19" }, after: { serial: "ABC125", model: "19 Gen5" }, actor: "u1", at: "2026-12-09T00:00:00Z" },
      { id: 3, store_id: "s1", entry_id: "other", reason: "x", before: { serial: "ZZZ" }, after: { serial: "YYY" }, actor: "u1", at: "2026-12-09T00:00:00Z" },
    ];
    expect(asFirstEntered(e, cs)).toMatchObject({ serial: "ABC123", model: "19" });
    expect(correctionCsvRows(cs[1], 12, TZ, "owner@shop.test")).toEqual([
      [12, "2026-12-08 18:00", "owner@shop.test", "typo again", "Serial number", "ABC124", "ABC125"],
      [12, "2026-12-08 18:00", "owner@shop.test", "typo again", "Model", "19", "19 Gen5"],
    ]);
  });
});

describe("downloads and search", () => {
  it("writes a line in the download's columns", () => {
    const row = bookCsvRow(entry({ disposed_on: "2026-12-09", disposed_kind: "sale", disposed_to_name: "Dee Dawson",
      disposed_to_address: "5 Main St", disposed_entered_at: "2026-12-09T20:30:00Z" }), TZ, true);
    expect(row.slice(0, 8)).toEqual([12, "Glock", null, "19", "ABC123", "Pistol", "9mm", "2026-12-07"]);
    expect(row.slice(11, 14)).toEqual(["2026-12-09", "Sold", "Dee Dawson"]);
    expect(row.slice(-3)).toEqual(["2026-12-07 12:00", "2026-12-09 14:30", "Yes"]);
  });

  it("keeps search terms from changing the filter", () => {
    expect(safeSearch("abc,123),or(x.eq.1*")).toBe("abc 123 or x.eq.1");
    expect(searchFilter("  ")).toBeNull();
    expect(searchFilter("1042")).toContain("number.eq.1042");
    expect(searchFilter("Smith")).not.toContain("number.eq");
    expect(searchFilter("Smith")).toContain("disposed_to_name.ilike.*Smith*");
  });
});
