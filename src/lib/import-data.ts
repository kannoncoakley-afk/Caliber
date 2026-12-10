import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ImportRecord, ImportReportRow } from "@/lib/types";

/** Whether database update 0007 is in: the imports table can be read. */
export async function hasImports(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from("imports").select("id").limit(1);
  return !error;
}

/** The store's imports, newest first. */
export async function loadImports(db: SupabaseClient, storeId: string, limit = 50): Promise<ImportRecord[]> {
  const { data } = await db.from("imports").select("*").eq("store_id", storeId).order("number", { ascending: false }).limit(limit);
  return (data ?? []) as ImportRecord[];
}

const REPORT_PAGE = 1000;

/**
 * What each row of an import wrote or tied together, in the file's order (up to 50,000 rows),
 * read 1,000 rows at a time. `complete` is false when a read failed part way, so a page never
 * passes off part of the list as all of it.
 */
export async function loadImportReport(db: SupabaseClient, importId: string): Promise<{ rows: ImportReportRow[]; complete: boolean }> {
  const rows: ImportReportRow[] = [];
  let after = 0;
  for (let i = 0; i < 60; i++) {
    const { data, error } = await db.rpc("import_report", { p_import: importId, p_after: after, p_limit: REPORT_PAGE });
    if (error || !Array.isArray(data)) return { rows, complete: false };
    const page = data as ImportReportRow[];
    rows.push(...page);
    if (page.length < REPORT_PAGE) return { rows, complete: true };
    after = page[page.length - 1].row_number;
  }
  return { rows, complete: false };
}

/** "Firearms: bound book and inventory" */
export function importWhat(i: Pick<ImportRecord, "kind" | "to_book" | "to_inventory">): string {
  if (i.kind === "stock") return "Other stock: inventory";
  return `Firearms: ${i.to_book && i.to_inventory ? "bound book and inventory" : i.to_book ? "bound book" : "inventory"}`;
}

/** The old record's place, without the source repeated on every line: "Page 12, Line 7". */
export function oldPlace(broughtForward: string | null, source: string | null): string {
  const bf = (broughtForward ?? "").trim();
  const src = (source ?? "").trim();
  return src && bf.toLowerCase().startsWith(`${src.toLowerCase()}, `) ? bf.slice(src.length + 2) : bf;
}

const n = (x: number) => x.toLocaleString("en-US");

/** What an import did, in a few words: "120 lines · 120 items · 3 left out". */
export function importResult(i: ImportRecord): string {
  return [
    i.to_book ? `${n(i.lines_written)} ${i.lines_written === 1 ? "line" : "lines"}` : "",
    i.to_inventory ? `${n(i.items_added)} ${i.items_added === 1 ? "item" : "items"}` : "",
    i.rows_skipped ? `${n(i.rows_skipped)} left out` : "",
    i.rows_problems ? `${n(i.rows_problems)} to fix` : "",
  ].filter(Boolean).join(" · ");
}

export function importState(i: ImportRecord): { label: string; className: string } {
  if (i.undone_at) return { label: "Undone", className: "pill late" };
  if (!i.finished_at) return { label: "Not finished", className: "pill arrived" };
  return { label: "Done", className: "pill done" };
}
