import { canManage, staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import { localDate } from "@/lib/dates";
import { BOOK_CSV_HEADER, CORRECTIONS_CSV_HEADER, bookCsvRow, correctionCsvRows } from "@/lib/book";
import { allBookLines, teamEmails } from "@/lib/book-data";
import { allRows, downloadFailed } from "@/lib/supabase/paged";
import { hasUpdate6, type BookCorrection } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The whole bound book as a spreadsheet: the daily copy kept at the store. Each download is
 * recorded in the activity log. ?what=corrections downloads the corrections report instead.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const { db, store, role } = await staffContext(params.get("store") ?? undefined);
  // Every buyer's name and address in one file: owners and managers only.
  if (!canManage(role)) return new Response("Only owners and managers can download the bound book.\n", { status: 403 });
  if (!hasUpdate6(store)) return new Response("Run database update 0006 first.\n", { status: 409 });
  const today = localDate(store.timezone);
  // A copy of the book must be whole: if any part can't be read, nothing is downloaded (or counted as today's copy).
  let corrections: BookCorrection[];
  let lines: Awaited<ReturnType<typeof allBookLines>>;
  try {
    [corrections, lines] = await Promise.all([
      allRows<BookCorrection>((a, b) => db.from("book_corrections").select("*").eq("store_id", store.id).order("id").range(a, b), 100),
      allBookLines(db, store.id),
    ]);
  } catch {
    return downloadFailed();
  }
  let body: string;
  let name: string;
  if (params.get("what") === "corrections") {
    const who = await teamEmails(db, store.id);
    const number = new Map(lines.map((l) => [l.id, l.number]));
    body = toCsv(CORRECTIONS_CSV_HEADER, corrections.flatMap((c) =>
      correctionCsvRows(c, number.get(c.entry_id) ?? 0, store.timezone, c.actor ? who.get(c.actor) ?? "Former staff member" : "")));
    name = `caliber-${store.slug}-bound-book-corrections-${today}.csv`;
  } else {
    const corrected = new Set(corrections.map((c) => c.entry_id));
    body = toCsv(BOOK_CSV_HEADER, lines.map((l) => bookCsvRow(l, store.timezone, corrected.has(l.id))));
    name = `caliber-${store.slug}-bound-book-${today}.csv`;
    const { error } = await db.rpc("record_book_download", { p_store: store.id, p_rows: lines.length });
    if (error) return new Response("Could not record the download. Try again.\n", { status: 500 });
  }
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
