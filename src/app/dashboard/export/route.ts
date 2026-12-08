import { canManage, staffContext } from "@/lib/staff";
import { toCsv } from "@/lib/csv";
import type { Transfer } from "@/lib/types";

export const dynamic = "force-dynamic";

const COLS: (keyof Transfer)[] = [
  "number", "status", "customer_name", "customer_phone", "customer_email", "firearm_type", "item_description",
  "source", "tracking", "booked_at", "arrived_at", "pickup_at", "completed_at", "fee_cents", "fee_paid", "notes",
  "sms_consent", "sms_consent_at", "sms_consent_source", "sms_opted_out_at",
];

export async function GET(req: Request) {
  const { db, store, role } = await staffContext(new URL(req.url).searchParams.get("store") ?? undefined);
  // Every customer's name, phone and email in one file: owners and managers only.
  if (!canManage(role)) return new Response("Only owners and managers can export transfers.\n", { status: 403 });
  const out: Transfer[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("transfers").select("*").eq("store_id", store.id).order("number").range(from, from + 999);
    out.push(...((data ?? []) as Transfer[]));
    if (!data || data.length < 1000) break;
  }
  const body = toCsv(COLS as string[], out.map((t) => COLS.map((c) => t[c] as unknown)));
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caliber-${store.slug}-transfers.csv"`,
      "cache-control": "no-store",
    },
  });
}
