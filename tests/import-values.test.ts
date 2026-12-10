import { describe, expect, it } from "vitest";
import type { Cell } from "@/lib/import/sheet";
import {
  cellText, dateOrder, findLicense, fixZip, fullYear, gtinValid, isScientific, isSheetError, onlyLicense, parseDate, parseMoney,
  parseSerial, parseUpc, parseWhole, suggestCondition, suggestKind, suggestPresence, suggestType,
} from "@/lib/import/values";

const t = (v: string): Cell => ({ v });
const TODAY = "2026-12-09";

describe("cell text", () => {
  it("cleans spaces, invisible characters and the ' Caliber puts before formulas", () => {
    expect(cellText(t("  Glock  19​ "))).toBe("Glock 19");
    expect(cellText(t("'=SUM(A1)"))).toBe("=SUM(A1)");
    expect(cellText(t("'-ABC"))).toBe("-ABC");
    expect(cellText(t("O'Neil"))).toBe("O'Neil");
    expect(cellText(t("1 Main St\r\n\r\n Ames, IA "), true)).toBe("1 Main St\nAmes, IA");
    expect(cellText(t("1 Main St\nAmes"))).toBe("1 Main St Ames");
    expect(cellText(undefined)).toBe("");
  });

  it("spots spreadsheet errors and scientific notation", () => {
    expect(["#N/A", "#REF!", "#VALUE!", "#DIV/0!", "#NAME?"].every(isSheetError)).toBe(true);
    expect(isSheetError("#12")).toBe(false);
    expect(["1.23457E+11", "7.64503E+11", "1E+11", "1.2e-05"].every(isScientific)).toBe(true);
    expect(["1E3", "12E3", "ABC123", "1.5"].some(isScientific)).toBe(false);
  });
});

describe("dates", () => {
  const date = (v: string, order: "mdy" | "dmy" = "mdy") => parseDate(t(v), order, TODAY);

  it.each([
    ["2023-07-15", "2023-07-15"], ["2023/7/5", "2023-07-05"], ["7/15/2023", "2023-07-15"], ["07-15-2023", "2023-07-15"],
    ["7.15.2023", "2023-07-15"], ["Jul 15, 2023", "2023-07-15"], ["July 15th 2023", "2023-07-15"], ["15 Jul 2023", "2023-07-15"],
    ["Sept 3, 2021", "2021-09-03"], ["2023 Jul 15", "2023-07-15"], ["Saturday, July 15, 2023", "2023-07-15"],
    ["7/15/2023 0:00", "2023-07-15"], ["7/15/2023 12:00:00 AM", "2023-07-15"], ["2023-07-15T00:00:00Z", "2023-07-15"],
    ["20230715", "2023-07-15"], ["Feb 29, 2024", "2024-02-29"],
  ])("reads %s", (v, want) => {
    expect(date(v)).toEqual({ value: want });
  });

  it("reads two-digit years as the latest year that isn't in the future, and says so", () => {
    expect(fullYear(26, TODAY)).toBe(2026);
    expect(fullYear(27, TODAY)).toBe(1927);
    expect(fullYear(99, TODAY)).toBe(1999);
    expect(date("7/15/23")).toEqual({ value: "2023-07-15", note: 'Read the two-digit year in "7/15/23" as 2023.' });
    expect(date("15-Jul-98")).toEqual({ value: "1998-07-15", note: 'Read the two-digit year in "15-Jul-98" as 1998.' });
  });

  it("works out day/month order from the column", () => {
    expect(dateOrder(["7/15/2023", "1/2/2023"])).toBe("mdy");
    expect(dateOrder(["15/7/2023", "1/2/2023"])).toBe("dmy");
    expect(dateOrder(["1/2/2023", "3/4/2023"])).toBe("mdy");
    expect(dateOrder(["15/7/2023", "7/15/2023"])).toBe("mdy");
    expect(date("15/07/2023", "dmy")).toEqual({ value: "2023-07-15" });
    expect(date("15/07/2023")).toEqual({ error: '"15/07/2023" doesn\'t fit the month/day/year order of the other dates in this column.' });
  });

  it("refuses dates that don't exist", () => {
    for (const v of ["2/30/2023", "2023-13-01", "Feb 30 2023", "next week", "7/15", "2023"]) {
      expect(date(v)).toEqual({ error: expect.stringMatching(/isn't a date Caliber can read/) });
    }
    expect(date("#REF!")).toEqual({ error: "The spreadsheet shows #REF! instead of a date." });
    expect(date("")).toBeNull();
  });

  it("converts workbook date cells exactly, and date numbers left as plain numbers", () => {
    expect(parseDate({ v: "2023-07-15", n: 45122, date: true }, "mdy", TODAY)).toEqual({ value: "2023-07-15" });
    expect(parseDate({ v: "43660", n: 43660, date: true }, "mdy", TODAY, true)).toEqual({ value: "2023-07-15" });
    expect(parseDate({ v: "45122", n: 45122 }, "mdy", TODAY)).toEqual({ value: "2023-07-15", note: "Read the spreadsheet date number 45122 as a date." });
    expect(parseDate(t("45122"), "mdy", TODAY)).toEqual({ value: "2023-07-15", note: "Read the spreadsheet date number 45122 as a date." });
    // A year on its own is not a date number.
    expect(parseDate({ v: "2023", n: 2023 }, "mdy", TODAY)).toEqual({ error: expect.stringMatching(/isn't a date/) });
  });
});

describe("amounts and counts", () => {
  it.each([
    ["24.99", 2499], ["$1,234.56", 123456], [" 5 ", 500], ["12.5", 1250], ["12.345", 1235], ["0.995", 100], [".99", 99],
    ["1.234,56", 123456], ["1,25", 125], ["USD 12", 1200], ["12.00 USD", 1200], ["1,000,000", 100_000_000],
  ])("reads %s as %i cents", (v, cents) => {
    expect(parseMoney(t(v))).toEqual({ value: cents });
  });

  it("reads workbook numbers and cents columns", () => {
    expect(parseMoney({ v: "412.5", n: 412.5 })).toEqual({ value: 41250 });
    expect(parseMoney({ v: "12.345", n: 12.345 })).toEqual({ value: 1235 });
    expect(parseMoney({ v: "54999", n: 54999 }, true)).toEqual({ value: 54999 });
    expect(parseMoney(t("54,999"), true)).toEqual({ value: 54999 });
    expect(parseMoney(t("549.99"), true)).toEqual({ error: expect.any(String) });
  });

  it("treats a dash as blank, and refuses the rest", () => {
    expect(parseMoney(t("$ -"))).toBeNull();
    expect(parseMoney(t(""))).toBeNull();
    expect(parseMoney(t("-5"))).toEqual({ error: '"-5" is below zero.' });
    expect(parseMoney(t("($12.00)"))).toEqual({ error: '"($12.00)" is below zero.' });
    expect(parseMoney({ v: "-3", n: -3 })).toEqual({ error: '"-3" is below zero.' });
    expect(parseMoney(t("call"))).toEqual({ error: '"call" isn\'t an amount Caliber can read. Write it like 24.99.' });
    expect(parseMoney(t("1000000.01"))).toEqual({ error: '"1000000.01" is more than $1,000,000.' });
  });

  it("reads whole numbers", () => {
    expect(parseWhole(t("1,200"), 100_000)).toEqual({ value: 1200 });
    expect(parseWhole(t("3 ea"), 100_000)).toEqual({ value: 3 });
    expect(parseWhole(t("2.0"), 100_000)).toEqual({ value: 2 });
    expect(parseWhole({ v: "4", n: 4 }, 100_000)).toEqual({ value: 4 });
    expect(parseWhole(t("2.5"), 100_000)).toEqual({ error: '"2.5" isn\'t a whole number.' });
    expect(parseWhole(t("-2"), 100_000)).toEqual({ error: '"-2" is below zero.' });
    expect(parseWhole(t("100001"), 100_000)).toEqual({ error: '"100001" is more than 100,000.' });
  });
});

describe("codes and numbers", () => {
  it("checks UPC check digits", () => {
    expect(gtinValid("764503037108")).toBe(true);
    expect(gtinValid("036000291452")).toBe(true);
    expect(gtinValid("764503037109")).toBe(false);
    expect(gtinValid("4006381333931")).toBe(true);
  });

  it("puts back a UPC's lost leading zero, and refuses damaged ones", () => {
    expect(parseUpc(t("764503037108"))).toEqual({ value: "764503037108" });
    expect(parseUpc(t("36000291452"))).toEqual({ value: "036000291452", note: "Put back the leading 0 the spreadsheet dropped from the UPC." });
    // Check digit doesn't work: kept as written, with a note to check it.
    expect(parseUpc(t("12345678901"))).toEqual({ value: "12345678901", note: expect.stringMatching(/has 11 digits, and a UPC has 12/) });
    expect(parseUpc(t("764503037107"))).toEqual({ value: "764503037107", note: expect.stringMatching(/last digit doesn't fit/) });
    expect(parseUpc(t("4006381333931"))).toEqual({ value: "4006381333931" }); // a good EAN-13
    expect(parseUpc(t("01234565"))).toEqual({ value: "01234565" }); // 8 digits (UPC-E): not checked
    expect(parseUpc(t("7 64503 03710 8"))).toEqual({ value: "764503037108" });
    expect(parseUpc(t("7.64503E+11"))).toEqual({ error: expect.stringMatching(/turned this UPC into 7.64503E\+11/) });
    expect(parseUpc(t("ABC"))).toEqual({ error: expect.stringMatching(/6 to 14 digits/) });
    expect(parseUpc(t("123"))).toEqual({ error: expect.stringMatching(/6 to 14 digits/) });
  });

  it("keeps serial numbers exactly, and catches ones a spreadsheet changed", () => {
    expect(parseSerial(t(" ABC-0012 "))).toEqual({ value: "ABC-0012" });
    expect(parseSerial(t("NSN"))).toEqual({ value: "NSN" });
    expect(parseSerial({ v: "123456", n: 123456 })).toEqual({ value: "123456", note: expect.stringMatching(/leading zeros/) });
    expect(parseSerial({ v: "000789", n: 789, pad: 6 })).toEqual({ value: "000789" });
    expect(parseSerial(t("1.23457E+11"))).toEqual({ error: expect.stringMatching(/turned this serial number into 1.23457E\+11/) });
    expect(parseSerial({ v: "1234567890123456", n: 1234567890123456 })).toEqual({ error: expect.stringMatching(/stored as a number/) });
    expect(parseSerial({ v: "2026-03-15", n: 46096, date: true })).toEqual({ error: expect.stringMatching(/turned this serial number into a date/) });
  });

  it("finds license numbers", () => {
    expect(findLicense("Sports South 1-23-456-78-9A-12345")).toBe("1-23-456-78-9A-12345");
    expect(findLicense("ffl 123456789a12345")).toBe("123456789A12345");
    expect(findLicense("1-23-45678")).toBe("1-23-45678");
    expect(findLicense("123 Main St, Ames, IA 50010")).toBeNull();
    expect(onlyLicense("FFL# 1-23-456-78-9A-12345")).toBe("1-23-456-78-9A-12345");
    expect(onlyLicense("1 23 456 78 9A 12345")).toBe("123456789A12345");
    expect(onlyLicense("123 Main St, Ames, IA 50010")).toBeNull();
    expect(onlyLicense("PO Box 1-23-456-78-9A-12345")).toBeNull();
  });

  it("puts back a ZIP code's lost leading zero", () => {
    expect(fixZip("2134")).toEqual({ zip: "02134", fixed: true });
    expect(fixZip("50309")).toEqual({ zip: "50309", fixed: false });
    expect(fixZip("21340000")).toEqual({ zip: "02134-0000", fixed: true });
    expect(fixZip("503091234")).toEqual({ zip: "50309-1234", fixed: false });
  });
});

describe("suggested choices", () => {
  it.each([
    ["PISTOL", "Pistol"], ["semi-auto pistol", "Pistol"], ["Rev", "Revolver"], ["Bolt Action Rifle", "Rifle"],
    ["shot gun", "Shotgun"], ["O/U", "Shotgun"], ["Lower Receiver", "Receiver"], ["SBR", "Short-barreled rifle"],
    ["suppressor", "Silencer"], ["AOW", "Any other weapon"], ["Handgun", "Handgun"], ["Black powder rifle", "Black powder rifle"],
  ])("type %s → %s", (v, want) => {
    expect(suggestType(v)).toBe(want);
  });

  it.each([
    ["Handgun Ammo", "ammunition"], ["Rifle Scopes", "optic"], ["Holsters", "accessory"], ["Pistol Magazines", "part"],
    ["Upper receivers", "part"], ["Lower receivers", "firearm"], ["Used Guns", "firearm"], ["T-Shirts", "apparel"],
    ["Gun Safes", "accessory"], ["Air Rifles", "other"], ["Optics", "optic"], ["Accessories", "accessory"], ["Misc", "other"],
    ["", "accessory"],
  ])("kind %s → %s", (v, want) => {
    expect(suggestKind(v, v === "" ? "accessory" : "other")).toBe(want);
  });

  it("reads new and used", () => {
    expect(["NIB", "new", "Factory New"].map((v) => suggestCondition(v, "used"))).toEqual(["new", "new", "new"]);
    expect(["Used", "LNIB", "Pre-owned", "Excellent", "Consignment"].map((v) => suggestCondition(v, "new"))).toEqual(Array(5).fill("used"));
    expect(suggestCondition("", "used")).toBe("used");
  });

  it("reads whether a firearm is still here", () => {
    expect(suggestPresence("In Stock")).toBe("here");
    expect(suggestPresence("Layaway")).toBe("here");
    expect(suggestPresence("Sold")).toBe("gone");
    expect(suggestPresence("Transferred out")).toBe("gone");
    expect(suggestPresence("On order")).toBe("gone");
    expect(suggestPresence("Yes", "In stock?")).toBe("here");
    expect(suggestPresence("No", "In stock?")).toBe("gone");
    expect(suggestPresence("Yes", "Sold")).toBe("gone");
    expect(suggestPresence("No", "Sold")).toBe("here");
    expect(suggestPresence("1", "On hand")).toBe("here");
    expect(suggestPresence("0", "On hand")).toBe("gone");
  });
});
