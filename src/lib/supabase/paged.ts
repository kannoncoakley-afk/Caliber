/**
 * Supabase returns at most 1,000 rows per request. This reads a query page by page so
 * lists and reports aren't silently cut off. The query must have a stable order (end it
 * with .order("id")). Stops after maxPages pages.
 *
 * If any page fails, it throws ReadError rather than returning what it has so far: half a
 * list, report, export or bound book looks complete when it isn't.
 */
export const PAGE_SIZE = 1000;

/** Thrown when rows couldn't be read, so nothing incomplete is shown or downloaded. */
export class ReadError extends Error {
  constructor() {
    super("Caliber couldn't read all of the records.");
    this.name = "ReadError";
  }
}

export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  maxPages = 20,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await page(i * PAGE_SIZE, i * PAGE_SIZE + PAGE_SIZE - 1);
    if (error || !data) throw new ReadError();
    out.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return out;
}

/**
 * True when a read failed, as opposed to asking for a page past the end of a counted list
 * (PostgREST answers that with PGRST103, and the page simply has no rows). A page that gets
 * true should throw ReadError rather than show an empty list as if there were nothing.
 */
export function readFailed(error: { code?: string } | null | undefined): boolean {
  return !!error && error.code !== "PGRST103";
}

/** What a download answers when it couldn't read everything, instead of handing over a partial file. */
export function downloadFailed(): Response {
  return new Response(
    "Caliber couldn't read all of the records just now, so nothing was downloaded. Go back and try again in a minute.\n",
    { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "60" } },
  );
}

/** How many ids go in one lookup: each adds about 40 characters to the request's web address. */
export const ID_BATCH = 50;

/**
 * Looks up the rows tied to a list of ids (say, the messages of every transfer on the desk), a
 * batch at a time, so a long list never makes a request too big to send and each answer stays
 * under the 1,000-row cap. Batches run side by side. Returns null if any batch fails, so the page
 * can say so instead of showing nothing.
 */
export async function rowsIn<T>(
  ids: readonly string[],
  lookup: (batch: string[]) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  size = ID_BATCH,
): Promise<T[] | null> {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += size) batches.push(unique.slice(i, i + size));
  const answers = await Promise.all(batches.map((b) => lookup(b)));
  if (answers.some((a) => a.error || !a.data)) return null;
  return answers.flatMap((a) => a.data as T[]);
}
