import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { formatMoney } from "@/lib/money";
import { formatUsPhone } from "@/lib/phone";
import { TICKET_CATEGORY_LABEL } from "@/lib/tickets";
import { hasUpdate4, type WorkTicket } from "@/lib/types";
import { PrintButton } from "@/components/PrintButton";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Ticket tag" };
export const dynamic = "force-dynamic";

/** A tag to attach to the item and a claim stub for the customer. */
export default async function TicketTag({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ store?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { db, store } = await staffContext(sp.store);
  if (!hasUpdate4(store) || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: t, error } = await db.from("work_tickets").select("*").eq("id", id).eq("store_id", store.id).maybeSingle<WorkTicket>();
  if (error) throw new ReadError();
  if (!t) notFound();
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
  return (
    <main className="print-page">
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <PrintButton label="Print tag" />
        <Link className="btn alt" href={`/dashboard/tickets/${t.id}?store=${store.id}`}>Back to ticket</Link>
      </div>
      <section className="tag">
        <div className="tag-no">#{t.number}</div>
        <p><b>{t.customer_name}</b> · {formatUsPhone(t.customer_phone)}</p>
        <p><b>{t.item_description}</b>{t.serial ? ` · SN ${t.serial}` : ""}</p>
        <p>{TICKET_CATEGORY_LABEL[t.category]}: {t.work_requested}</p>
        <p>In {day(t.received_at)}{t.promised_on ? ` · promised ${t.promised_on}` : ""}{t.estimate_cents != null ? ` · estimate ${formatMoney(t.estimate_cents)}` : ""}</p>
        {t.is_firearm && <p className="tag-rule">Return only to the person who left it, after an ID check.{t.logged_in_book ? "" : " Log in the A&D book if kept overnight."}</p>}
      </section>
      <section className="tag stub">
        <div className="tag-no">#{t.number}</div>
        <p><b>{store.name}</b>{store.phone ? ` · ${store.phone}` : ""}</p>
        <p>Claim check for {t.customer_name}: {t.item_description}</p>
        <p>Dropped off {day(t.received_at)}{t.promised_on ? `. Promised ${t.promised_on}` : ""}.</p>
        <p>Bring this and a photo ID to pick up. Firearms are returned only to the person who left them.</p>
      </section>
    </main>
  );
}
