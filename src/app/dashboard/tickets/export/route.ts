import { canManage, staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import { allRows, downloadFailed } from "@/lib/supabase/paged";
import { TICKET_EXPORT_COLUMNS, ticketExportRow } from "@/lib/tickets";
import { hasUpdate4, type WorkTicket } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Every service ticket as CSV, so the store keeps its own copy and can take its data elsewhere. */
export async function GET(req: Request) {
  const { db, store, role } = await staffContext(new URL(req.url).searchParams.get("store") ?? undefined);
  if (!canManage(role)) return new Response("Only owners and managers can export service tickets.\n", { status: 403 });
  if (!hasUpdate4(store)) return new Response("Run database update 0004 first.\n", { status: 409 });
  let tickets: WorkTicket[];
  try {
    tickets = await allRows<WorkTicket>((from, to) =>
      db.from("work_tickets").select("*").eq("store_id", store.id).order("number").order("id").range(from, to), 100);
  } catch {
    return downloadFailed();
  }
  const { data: team } = await db.rpc("store_team", { p_store: store.id });
  const who = new Map(((team ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));
  const body = toCsv([...TICKET_EXPORT_COLUMNS], tickets.map((t) => ticketExportRow(t, (id) => who.get(id))));
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caliber-${store.slug}-tickets.csv"`,
      "cache-control": "no-store",
    },
  });
}
