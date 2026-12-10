"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canManage, staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { checkSendRow, type Existing, type SendRow } from "@/lib/import/plan";
import { importDbError } from "@/lib/import/errors";
import type { ImportKind } from "@/lib/import/fields";

export interface ActionError { error: string; /** The file's row the error is about. */ row?: number }

/** Most keys of each kind looked up in one call (the browser sends more in several calls). */
const MAX_KEYS = 5_000;
/** Most rows in one batch (the database takes up to 500). */
const MAX_ROWS = 500;

const uuid = z.string().uuid();
const keyList = z.array(z.string().max(250)).max(MAX_KEYS);
const keysSchema = z.object({ serials: keyList, skus: keyList, upcs: keyList, names: keyList, refs: keyList }).strict();
const startSchema = z.object({
  kind: z.enum(["firearms", "stock"]),
  toBook: z.boolean(),
  toInventory: z.boolean(),
  fileName: z.string().max(1_000),
  source: z.string().max(1_000),
  rowsTotal: z.number().int().min(1).max(50_000),
}).strict();
const count = z.number().int().min(0).max(50_000);

/**
 * The store, for an owner or manager. Never another store: if the page's store can't be
 * opened any more, nothing is read or written.
 */
async function managerOf(storeId: string) {
  const ctx = await staffContext(storeId);
  if (ctx.store.id !== storeId) return { error: "This store can't be opened any more. Reload the page." } as const;
  if (!canManage(ctx.role)) return { error: "Only an owner or manager can import." } as const;
  return ctx;
}

/** Lines on hand and active items that match the file, so they're skipped or linked instead of added twice. */
export async function checkExisting(storeId: string, keys: unknown): Promise<{ existing: Existing } | ActionError> {
  const ctx = await managerOf(storeId);
  if ("error" in ctx) return ctx;
  const k = keysSchema.safeParse(keys);
  if (!k.success) return { error: "Too much to check at once. Reload the page and try again." };
  const { data, error } = await ctx.db.rpc("import_existing", {
    p_store: ctx.store.id, p_serials: k.data.serials, p_skus: k.data.skus, p_upcs: k.data.upcs, p_names: k.data.names, p_refs: k.data.refs,
  });
  if (error || !data) return { error: importDbError(error?.message, error?.code).error };
  const d = data as Partial<Existing>;
  return { existing: { lines: d.lines ?? [], items: d.items ?? [] } };
}

/** Starts an import: numbered, and in the activity log. Rows follow with importChunk. */
export async function startImport(storeId: string, input: unknown): Promise<{ id: string; number: number } | ActionError> {
  const ctx = await managerOf(storeId);
  if ("error" in ctx) return ctx;
  const p = startSchema.safeParse(input);
  if (!p.success) return { error: "Something about this import isn't right. Reload the page and start again." };
  const x = p.data;
  const { data, error } = await ctx.db.rpc("import_start", {
    p_store: ctx.store.id, p_kind: x.kind, p_to_book: x.toBook, p_to_inventory: x.toInventory,
    p_file_name: x.fileName.slice(0, 200), p_source: x.source.trim(), p_rows_total: x.rowsTotal,
  });
  if (error || !data) return { error: importDbError(error?.message, error?.code).error };
  const d = data as { id: string; number: number };
  return { id: d.id, number: d.number };
}

/**
 * One batch of rows. Every row is checked again here by the same rules, and what's written is
 * what these checks return, never the browser's copy as sent. A batch is all or nothing, and
 * sending it again never adds a row twice.
 */
export async function importChunk(storeId: string, importId: string, rows: unknown): Promise<
  { done: number; skipped: number; items: number; lines: [number, number][] } | ActionError
> {
  const ctx = await managerOf(storeId);
  if ("error" in ctx) return ctx;
  if (!uuid.safeParse(importId).success) return { error: "That import was not found." };
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ROWS) return { error: `Send 1 to ${MAX_ROWS} rows at a time.` };
  const { data: imp } = await ctx.db.from("imports")
    .select("id, kind, to_book, to_inventory, finished_at")
    .eq("id", importId).eq("store_id", ctx.store.id).maybeSingle<{ id: string; kind: ImportKind; to_book: boolean; to_inventory: boolean; finished_at: string | null }>();
  if (!imp) return { error: "That import was not found." };
  if (imp.finished_at) return { error: "This import is finished. Start a new one to bring in more." };
  const today = localDate(ctx.store.timezone);
  const clean: SendRow[] = [];
  const seen = new Set<number>();
  for (const raw of rows) {
    const r = checkSendRow(raw, { kind: imp.kind, toBook: imp.to_book, toInventory: imp.to_inventory, today });
    if ("error" in r) {
      const n = (raw as { row?: unknown } | null)?.row;
      return { error: r.error, row: typeof n === "number" ? n : undefined };
    }
    if (seen.has(r.row.row)) return { error: `Row ${r.row.row} is in this batch twice.`, row: r.row.row };
    seen.add(r.row.row);
    clean.push(r.row);
  }
  const { data, error } = await ctx.db.rpc("import_chunk", { p_import: imp.id, p_rows: clean });
  if (error || !data) return importDbError(error?.message, error?.code, error?.details);
  const d = data as { done: number; skipped: number; items: number; lines: [number, number][] };
  return { done: d.done, skipped: d.skipped, items: d.items, lines: d.lines ?? [] };
}

export interface ImportTotals { done: number; lines: number; items: number; first: number | null; last: number | null }

/** Done: the totals go in the import's record and the activity log. Returns what the import wrote, as the database counted it. */
export async function finishImport(storeId: string, importId: string, skipped: number, problems: number): Promise<{ totals: ImportTotals } | ActionError> {
  const ctx = await managerOf(storeId);
  if ("error" in ctx) return ctx;
  if (!uuid.safeParse(importId).success) return { error: "That import was not found." };
  const s = count.safeParse(skipped), p = count.safeParse(problems);
  const { data, error } = await ctx.db.rpc("import_finish", { p_import: importId, p_skipped: s.success ? s.data : 0, p_problems: p.success ? p.data : 0 });
  revalidatePath("/dashboard", "layout");
  if (error || !data) return { error: importDbError(error?.message, error?.code).error };
  const d = data as { rows_done: number; lines_written: number; items_added: number; first_line: number | null; last_line: number | null };
  return { totals: { done: d.rows_done, lines: d.lines_written, items: d.items_added, first: d.first_line, last: d.last_line } };
}

const back = (storeId: string, id: string, msg: string): never => {
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/import/${id}?store=${storeId}&msg=${encodeURIComponent(msg)}`);
};

/** Archives what an inventory-only import added (items sold, received or changed since are kept). */
export async function undoImport(storeId: string, importId: string, form: FormData) {
  const ctx = await managerOf(storeId);
  if (!uuid.safeParse(importId).success) redirect(`/dashboard/import?store=${storeId}`);
  if ("error" in ctx) return back(storeId, importId, ctx.error);
  if (form.get("confirm") !== "on") return back(storeId, importId, "Tick the box to confirm, then press Undo again.");
  const { data, error } = await ctx.db.rpc("import_undo", { p_import: importId });
  if (error || !data) return back(storeId, importId, importDbError(error?.message, error?.code).error);
  const d = data as { archived: number; kept: number };
  const items = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "item" : "items"}`;
  back(storeId, importId, d.kept > 0
    ? `Undone: ${items(d.archived)} archived. ${items(d.kept)} kept, because ${d.kept === 1 ? "it has" : "they have"} been sold, received, adjusted or put in the bound book since. Archive ${d.kept === 1 ? "it" : "them"} by hand if ${d.kept === 1 ? "it's" : "they're"} not yours.`
    : `Undone: ${items(d.archived)} archived. You can find ${d.archived === 1 ? "it" : "them"} under Archived in Inventory.`);
}

/** Closes an import that stopped part way (a lost connection, a closed tab), so it shows what it brought in. */
export async function closeImport(storeId: string, importId: string) {
  const ctx = await managerOf(storeId);
  if (!uuid.safeParse(importId).success) redirect(`/dashboard/import?store=${storeId}`);
  if ("error" in ctx) return back(storeId, importId, ctx.error);
  const { error } = await ctx.db.rpc("import_finish", { p_import: importId, p_skipped: 0, p_problems: 0 });
  back(storeId, importId, error ? importDbError(error.message, error.code).error
    : "Closed. To bring in the rest, import the file again: rows already here are found and left out.");
}
