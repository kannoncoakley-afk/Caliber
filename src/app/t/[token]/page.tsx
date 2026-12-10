import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DemoNotice } from "@/components/DemoNotice";
import { formatSlot, upcomingSlots } from "@/lib/slots";
import type { Store, Transfer } from "@/lib/types";
import { canText, smsDisclosure } from "@/lib/consent";
import { choosePickup, setTexts } from "./actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Your transfer", robots: { index: false } };
export const dynamic = "force-dynamic";

const STEPS = ["expected", "arrived", "scheduled", "done"] as const;

export default async function TrackPage({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ new?: string; error?: string; texts?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f]{32}$/.test(token)) notFound();
  const db = supabaseAdmin();
  const { data: t, error: dbError } = await db.from("transfers").select("*").eq("public_token", token).maybeSingle<Transfer>();
  if (dbError) {
    console.error(`[transfer status page] database error: ${dbError.message}`);
    throw new ReadError(); // a dropped connection isn't "this link doesn't exist"
  }
  if (!t) notFound();
  const { data: store } = await db.from("stores").select("*").eq("id", t.store_id).single<Store>();
  if (!store) notFound();

  const tz = store.timezone;
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso)) : "");
  const at = STEPS.indexOf(t.status as (typeof STEPS)[number]);
  const canPick = t.status === "arrived" || t.status === "scheduled";
  const open = t.status !== "done" && t.status !== "cancelled";
  const texts = smsDisclosure(store.notice_name, "tracking");

  return (
    <>
      <header className="top"><b>{store.name}</b></header>
      {store.is_demo && <DemoNotice />}
      <main className="narrow">
        {sp.new && <p className="panel">Booked. Send the seller the shipping details below.</p>}
        <p className="muted">Order #{t.number} · {t.customer_name}</p>
        <h1>{t.item_description}</h1>
        {t.status === "cancelled" ? <p className="err">This transfer was cancelled. Call the store with questions.</p> : (
          <ol className="tl">
            <li className={at >= 0 ? "on" : ""}>Booked <span className="muted">{day(t.booked_at)}</span></li>
            <li className={at >= 1 ? "on" : ""}>Arrived at the store <span className="muted">{day(t.arrived_at)}</span></li>
            <li className={at >= 2 ? "on" : ""}>Pickup time set <span className="muted">{t.pickup_at ? formatSlot(t.pickup_at, tz) : ""}</span></li>
            <li className={at >= 3 ? "on" : ""}>Picked up <span className="muted">{day(t.completed_at)}</span></li>
          </ol>
        )}

        {t.status === "expected" && (
          <section className="card">
            <h2>Ship to</h2>
            <p className="muted">Give the seller this exact address and license information.</p>
            <div className="panel">{store.ffl_ship_to || "Ask the store for its shipping details."}{"\n"}Reference: order #{t.number}, {t.customer_name}</div>
          </section>
        )}

        {canPick && (
          <section className="card">
            <h2>{t.status === "scheduled" ? "Change your pickup time" : "Pick a pickup time"}</h2>
            {sp.error && <p className="err">That time is no longer available. Pick another.</p>}
            <form action={choosePickup.bind(null, token)} className="slots">
              {upcomingSlots(store.pickup_hours, tz).map((s) => (
                <button key={s.toISOString()} name="slot" value={s.toISOString()} type="submit">{formatSlot(s, tz)}</button>
              ))}
            </form>
          </section>
        )}

        {t.status === "scheduled" && t.pickup_at && (
          <p className="panel">See you {formatSlot(t.pickup_at, tz)}. Bring a valid photo ID. You will complete Form 4473 and the background check at the counter.</p>
        )}

        {open && (
          <section className="card" id="updates">
            <h2>Order updates</h2>
            {sp.texts === "on" && <p className="panel" role="status">Texts are on.</p>}
            {sp.texts === "off" && <p className="panel" role="status">Texts are off. You will not get more texts about this order.</p>}
            {sp.texts === "check" && <p className="err" role="alert">Check the box to turn on texts.</p>}
            {sp.texts === "busy" && <p className="err" role="alert">Too many changes. Try again later.</p>}
            {canText(t) ? (
              <form action={setTexts.bind(null, token)} className="row" style={{ justifyContent: "space-between" }}>
                <span>Texts go to the number ending {t.customer_phone.slice(-4)}.</span>
                <button className="alt" type="submit" name="intent" value="off">Stop texts</button>
              </form>
            ) : (
              <form action={setTexts.bind(null, token)} className="stack">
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
