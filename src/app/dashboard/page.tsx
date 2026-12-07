import Link from "next/link";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { formatUsPhone } from "@/lib/phone";
import { formatSlot, upcomingSlots } from "@/lib/slots";
import { daysSince, needsAttention } from "@/lib/transfers";
import { STATUS_LABEL, type Transfer } from "@/lib/types";
import { signOut } from "../login/actions";
import { cancelTransfer, checkIn, counter, markArrived, schedulePickup, sendReminder } from "./actions";

export const metadata: Metadata = { title: "Transfer desk" };
export const dynamic = "force-dynamic";

const FILTERS = {
  open: { label: "Open", test: (t: Transfer) => !["done", "cancelled"].includes(t.status) },
  expected: { label: "Expected", test: (t: Transfer) => t.status === "expected" },
  shelf: { label: "On the shelf", test: (t: Transfer) => t.status === "arrived" || t.status === "scheduled" },
  attention: { label: "Needs attention", test: (t: Transfer) => needsAttention(t) },
  done: { label: "Picked up", test: (t: Transfer) => t.status === "done" },
} as const;
type FilterKey = keyof typeof FILTERS;

export default async function Dashboard({ searchParams }: {
  searchParams: Promise<{ store?: string; f?: string; q?: string; msg?: string }>;
}) {
  const sp = await searchParams;
  const { db, stores, store } = await staffContext(sp.store);
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const { data } = await db.from("transfers").select("*").eq("store_id", store.id)
    .or(`status.in.(expected,arrived,scheduled),updated_at.gte.${since}`).order("booked_at", { ascending: false }).limit(500);
  const all = (data ?? []) as Transfer[];
  const f: FilterKey = sp.f && sp.f in FILTERS ? (sp.f as FilterKey) : "open";
  const q = (sp.q ?? "").toLowerCase().trim();
  const rows = all.filter(FILTERS[f].test).filter((t) => !q ||
    [t.number, t.customer_name, t.customer_phone, t.item_description, t.tracking].join(" ").toLowerCase().includes(q));
  const count = (k: FilterKey) => all.filter(FILTERS[k].test).length;
  const tz = store.timezone;
  const slots = upcomingSlots(store.pickup_hours, tz);
  const s = store.id;
  const link = (k: FilterKey) => `/dashboard?store=${s}&f=${k}`;

  return (
    <>
      <header className="top">
        <b className="brand">Caliber</b>
        {stores.length > 1 && stores.map((x) => <Link key={x.store.id} href={`/dashboard?store=${x.store.id}`}>{x.store.name}</Link>)}
        <Link href={`/dashboard/settings?store=${s}`}>Settings</Link>
        <Link href={`/dashboard/export?store=${s}`}>Export CSV</Link>
        <form action={signOut}><button className="alt" type="submit">Sign out</button></form>
      </header>
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div><h1>Transfer desk</h1><p className="muted">{store.name} · booking page: /s/{store.slug}</p></div>
          <form action={checkIn.bind(null, s)} className="row">
            <input name="code" placeholder="Scan tracking or order number" aria-label="Tracking or order number" autoFocus autoComplete="off" style={{ width: 280 }} />
            <button type="submit">Check in</button>
          </form>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}

        <div className="stats">
          <div><b>{count("expected")}</b><span className="muted">Expected</span></div>
          <div><b>{count("shelf")}</b><span className="muted">On the shelf</span></div>
          <div><b>{all.filter((t) => t.status === "scheduled").length}</b><span className="muted">Pickups booked</span></div>
          <div><b className={count("attention") ? "err" : ""}>{count("attention")}</b><span className="muted">Need attention</span></div>
        </div>

        <nav className="row" aria-label="Filter">
          {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
            <Link key={k} className={k === f ? "btn" : "btn alt"} href={link(k)}>{FILTERS[k].label} ({count(k)})</Link>
          ))}
          <form className="row" style={{ marginLeft: "auto" }}>
            <input type="hidden" name="store" value={s} /><input type="hidden" name="f" value={f} />
            <input name="q" defaultValue={sp.q} placeholder="Search name, model, tracking" aria-label="Search" style={{ width: 240 }} />
          </form>
        </nav>

        <div style={{ marginTop: 16 }}>
          {rows.length === 0 && <p className="muted">Nothing here. Try another filter, or share your booking page with customers.</p>}
          {rows.map((t) => {
            const late = needsAttention(t);
            const age = t.status === "expected" ? `${daysSince(t.booked_at)} days since booked` : t.arrived_at && t.status !== "done" ? `${daysSince(t.arrived_at)} days on shelf` : "";
            return (
              <details key={t.id} className="card">
                <summary className="row">
                  <span className={`pill ${late ? "late" : t.status}`}>{late ? "Needs attention" : STATUS_LABEL[t.status]}</span>
                  <b>#{t.number} {t.customer_name}</b>
                  <span>{t.item_description}</span>
                  <span className="muted">{age}{t.pickup_at && t.status === "scheduled" ? ` · ${formatSlot(t.pickup_at, tz)}` : ""}</span>
                </summary>
                <div className="two" style={{ marginTop: 12 }}>
                  <div>
                    <p>{formatUsPhone(t.customer_phone)}{t.customer_email ? ` · ${t.customer_email}` : ""}</p>
                    <p className="muted">{t.firearm_type === "handgun" ? "Handgun" : "Long gun"} · {t.source ?? "Source not given"} · {t.tracking ?? "No tracking yet"}</p>
                    <p className="muted">Fee ${(t.fee_cents / 100).toFixed(2)} {t.fee_paid ? "paid" : "due at pickup"}</p>
                  </div>
                  <div>
                    {t.status === "expected" && (
                      <form action={markArrived.bind(null, s, t.id)}><button type="submit">Mark arrived and notify</button></form>
                    )}
                    {(t.status === "arrived" || t.status === "scheduled") && (
                      <>
                        <form action={schedulePickup.bind(null, s, t.id)} className="row" style={{ marginBottom: 12 }}>
                          <select name="slot" aria-label="Pickup time">{slots.map((d) => <option key={d.toISOString()} value={d.toISOString()}>{formatSlot(d, tz)}</option>)}</select>
                          <button className="alt" type="submit">Book pickup</button>
                        </form>
                        <form action={counter.bind(null, s, t.id)}>
                          <label className="check"><input type="checkbox" name="id_checked" defaultChecked={t.checklist.id_checked} />Valid photo ID matches the order</label>
                          <label className="check"><input type="checkbox" name="form_4473_done" defaultChecked={t.checklist.form_4473_done} />Form 4473 completed</label>
                          <label className="check"><input type="checkbox" name="background_proceed" defaultChecked={t.checklist.background_proceed} />Background check: proceed</label>
                          <div className="row">
                            <button type="submit" name="intent" value="complete">Complete pickup</button>
                            <button className="alt" type="submit" name="intent" value="save">Save checklist</button>
                          </div>
                        </form>
                        <form action={sendReminder.bind(null, s, t.id)} style={{ marginTop: 8 }}><button className="alt" type="submit">Send reminder</button></form>
                      </>
                    )}
                    {!["done", "cancelled"].includes(t.status) && (
                      <form action={cancelTransfer.bind(null, s, t.id)} style={{ marginTop: 8 }}><button className="alt" type="submit">Cancel transfer</button></form>
                    )}
                    {t.status === "done" && <p className="muted">Picked up {new Date(t.completed_at!).toLocaleDateString("en-US", { timeZone: tz })}. Form 4473 and background check records stay in your compliance system.</p>}
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      </main>
    </>
  );
}
