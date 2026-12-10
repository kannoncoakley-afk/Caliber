import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DemoNotice } from "@/components/DemoNotice";
import { canText, smsDisclosure } from "@/lib/consent";
import { formatMoney } from "@/lib/money";
import { formatDay } from "@/lib/dates";
import type { Store, WorkTicket } from "@/lib/types";
import { setTicketTexts } from "./actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Your service order", robots: { index: false } };
export const dynamic = "force-dynamic";

const STEPS = ["open", "in_progress", "ready", "picked_up"] as const;

/**
 * The customer's view of a service order. Like transfer pages, it shows only what the
 * customer already knows: their own description of the item and where the work stands.
 */
export default async function ServiceOrderPage({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ texts?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f]{32}$/.test(token)) notFound();
  const db = supabaseAdmin();
  const { data: t, error: dbError } = await db.from("work_tickets").select("*").eq("public_token", token).maybeSingle<WorkTicket>();
  if (dbError) {
    console.error(`[repair status page] database error: ${dbError.message}`);
    throw new ReadError(); // a dropped connection isn't "this link doesn't exist"
  }
  if (!t) notFound();
  const { data: store } = await db.from("stores").select("*").eq("id", t.store_id).single<Store>();
  if (!store) notFound();

  const tz = store.timezone;
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso)) : "");
  const step = t.status === "waiting_parts" ? 1 : STEPS.indexOf(t.status as (typeof STEPS)[number]);
  const open = t.status !== "picked_up" && t.status !== "cancelled";
  const texts = smsDisclosure(store.notice_name, "tracking");
  const amount = t.final_cents ?? t.estimate_cents;

  return (
    <>
      <header className="top"><b>{store.name}</b></header>
      {store.is_demo && <DemoNotice />}
      <main className="narrow">
        <p className="muted">Service order #{t.number} · {t.customer_name}</p>
        <h1>{t.item_description}</h1>
        {t.status === "cancelled" ? <p className="err">This service order was cancelled. Call the store with questions.</p> : (
          <ol className="tl">
            <li className={step >= 0 ? "on" : ""}>Checked in <span className="muted">{day(t.received_at)}</span></li>
            <li className={step >= 1 ? "on" : ""}>
              {t.status === "waiting_parts" ? "Waiting on parts" : "Work in progress"}
            </li>
            <li className={step >= 2 ? "on" : ""}>Ready for pickup <span className="muted">{day(t.ready_at)}</span></li>
            <li className={step >= 3 ? "on" : ""}>Picked up <span className="muted">{day(t.closed_at)}</span></li>
          </ol>
        )}

        {t.status === "ready" && (
          <p className="panel">
            It&apos;s ready. Bring a photo ID{t.is_firearm ? ": a firearm goes back only to the person who dropped it off" : ""}.
            {store.phone ? ` Questions? Call ${store.phone}.` : ""}
          </p>
        )}
        {open && t.status !== "ready" && t.promised_on && (
          <p className="muted">The store expects it ready by {formatDay(t.promised_on)}.</p>
        )}

        <section className="card">
          <h2>Work requested</h2>
          <p style={{ whiteSpace: "pre-wrap" }}>{t.work_requested}</p>
          {t.work_done && (<><h3 style={{ fontSize: 15 }}>Work done</h3><p style={{ whiteSpace: "pre-wrap" }}>{t.work_done}</p></>)}
          {amount != null && (
            <p className="muted">{t.final_cents != null ? "Total" : "Estimate"}: {formatMoney(amount)}{t.paid ? " (paid)" : ""}</p>
          )}
        </section>

        {open && (
          <section className="card" id="updates">
            <h2>Updates</h2>
            {sp.texts === "on" && <p className="panel" role="status">Texts are on.</p>}
            {sp.texts === "off" && <p className="panel" role="status">Texts are off. You will not get more texts about this order.</p>}
            {sp.texts === "check" && <p className="err" role="alert">Check the box to turn on texts.</p>}
            {sp.texts === "busy" && <p className="err" role="alert">Too many changes. Try again later.</p>}
            {canText(t) ? (
              <form action={setTicketTexts.bind(null, token)} className="row" style={{ justifyContent: "space-between" }}>
                <span>Texts go to the number ending {t.customer_phone.slice(-4)}.</span>
                <button className="alt" type="submit" name="intent" value="off">Stop texts</button>
              </form>
            ) : (
              <form action={setTicketTexts.bind(null, token)} className="stack">
                <div className="consent">
                  <label className="check"><input type="checkbox" name="sms_ok" />{texts.label}</label>
                  <p className="fine">{texts.details} <Link href="/texting">Texting terms</Link> · <Link href="/privacy">Privacy policy</Link></p>
                </div>
                <div><button type="submit" name="intent" value="on">Turn on texts</button></div>
              </form>
            )}
            {t.customer_email && <p className="muted">Email updates go to {t.customer_email}.</p>}
          </section>
        )}
      </main>
    </>
  );
}
