import { describe, expect, it } from "vitest";
import { ID_BATCH, PAGE_SIZE, ReadError, allRows, downloadFailed, rowsIn } from "@/lib/supabase/paged";

const ok = (data: unknown[]) => Promise.resolve({ data, error: null });
const failed = () => Promise.resolve({ data: null, error: { message: "timeout" } });
const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

describe("allRows", () => {
  it("reads page after page until a short page", async () => {
    const asked: [number, number][] = [];
    const rows = await allRows<number>((from, to) => {
      asked.push([from, to]);
      const n = from === 0 ? PAGE_SIZE : 3;
      return ok(Array.from({ length: n }, (_, i) => from + i));
    });
    expect(asked).toEqual([[0, 999], [1000, 1999]]);
    expect(rows).toHaveLength(PAGE_SIZE + 3);
    expect(rows.at(-1)).toBe(1002);
  });

  it("stops after maxPages", async () => {
    let calls = 0;
    const rows = await allRows<number>(() => { calls++; return ok(new Array(PAGE_SIZE).fill(1)); }, 3);
    expect(calls).toBe(3);
    expect(rows).toHaveLength(3 * PAGE_SIZE);
  });

  it("throws instead of returning part of a list when any page fails", async () => {
    let calls = 0;
    const read = allRows<number>(() => (++calls === 1 ? ok(new Array(PAGE_SIZE).fill(1)) : failed()));
    await expect(read).rejects.toBeInstanceOf(ReadError);
    await expect(allRows(() => failed())).rejects.toThrow("couldn't read all of the records");
    await expect(allRows(() => Promise.resolve({ data: null, error: null }))).rejects.toBeInstanceOf(ReadError);
  });
});

describe("rowsIn", () => {
  it("asks in batches small enough for one request, side by side", async () => {
    const batches: string[][] = [];
    const rows = await rowsIn<{ id: string }>(ids(120), (batch) => {
      batches.push(batch);
      return ok(batch.map((id) => ({ id })));
    });
    expect(ID_BATCH).toBe(50);
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20]);
    expect(rows!.map((r) => r.id)).toEqual(ids(120));
    // 50 ids of 36 characters, comma-separated and URL-encoded, stay far below common URL limits
    const longest = batches[0].map(() => "00000000-0000-0000-0000-000000000000").join("%2C");
    expect(longest.length).toBeLessThan(2_500);
  });

  it("asks once for each id even when the list repeats it", async () => {
    const asked: string[] = [];
    await rowsIn(["a", "b", "a", "c", "b"], (batch) => { asked.push(...batch); return ok([]); });
    expect(asked).toEqual(["a", "b", "c"]);
  });

  it("doesn't ask at all for no ids", async () => {
    let calls = 0;
    expect(await rowsIn([], () => { calls++; return ok([]); })).toEqual([]);
    expect(calls).toBe(0);
  });

  it("returns null when any batch fails, so the page can say so", async () => {
    let calls = 0;
    const rows = await rowsIn(ids(101), () => (++calls === 2 ? failed() : ok([{ x: 1 }])));
    expect(calls).toBe(3);
    expect(rows).toBeNull();
  });

  it("takes a custom batch size", async () => {
    const sizes: number[] = [];
    await rowsIn(ids(7), (batch) => { sizes.push(batch.length); return ok([]); }, 3);
    expect(sizes).toEqual([3, 3, 1]);
  });
});

describe("downloadFailed", () => {
  it("says nothing was downloaded rather than handing over a partial file", async () => {
    const res = downloadFailed();
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("content-disposition")).toBeNull();
    expect(await res.text()).toMatch(/nothing was downloaded.*try again/i);
  });
});
