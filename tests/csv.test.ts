import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";

describe("csv export", () => {
  it("quotes cells and blocks spreadsheet formulas", () => {
    const out = toCsv(["a", "b"], [["=HYPERLINK(\"x\")", 'say "hi"'], [null, 42]]);
    expect(out).toBe('"a","b"\r\n"\'=HYPERLINK(""x"")","say ""hi"""\r\n"","42"\r\n');
  });
});
