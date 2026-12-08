import { canManage, staffContext } from "@/lib/staff";
import { describeActivity } from "@/lib/activity";
import { toCsv } from "@/lib/csv";
import type { AuditRow } from "@/lib/types";

export const dynamic = "force-dynamic";

/** The activity log as CSV, for an insurer, an auditor or the store's own records. */
export async function GET(req: Request) {
  const { db, store, role } = await staffContext(new URL(req.url).searchParams.get("store") ?? undefined);
  if (!canManage(role)) return new Response("Only owners and managers can export the activity log.\n", { status: 403 });
  const rows: AuditRow[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data } = await db.from("audit_log").select("id, transfer_id, actor, action, detail, at")
      .eq("store_id", store.id).order("at", { ascending: false }).order("id", { ascending: false }).range(from, from + 999);
    rows.push(...((data ?? []) as AuditRow[]));
    if (!data || data.length < 1000) break;
  }
  const { data: team } = await db.rpc("store_team", { p_store: store.id });
  const who = new Map(((team ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));
  const body = toCsv(["at", "who", "action", "description", "detail"], rows.map((r) => [
    r.at, r.actor ? who.get(r.actor) ?? r.actor : "customer or system", r.action, describeActivity(r).text, JSON.stringify(r.detail),
  ]));
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caliber-${store.slug}-activity.csv"`,
      "cache-control": "no-store",
    },
  });
}
