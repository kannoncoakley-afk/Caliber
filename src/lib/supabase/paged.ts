/**
 * Supabase returns at most 1,000 rows per request. This reads a query page by page so
 * lists and reports aren't silently cut off. The query must have a stable order (end it
 * with .order("id")). Stops after maxPages pages.
 */
export const PAGE_SIZE = 1000;

export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  maxPages = 20,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await page(i * PAGE_SIZE, i * PAGE_SIZE + PAGE_SIZE - 1);
    if (error || !data) break;
    out.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return out;
}
