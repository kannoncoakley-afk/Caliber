import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { formatUsPhone } from "@/lib/phone";
import { formatSlot, upcomingSlots } from "@/lib/slots";
import { ageLabel, manualNotice, needsAttention, trackingLink } from "@/lib/transfers";
import { STATUS_LABEL, hasUpdate4, hasUpdate6, type BookEntry, type Transfer } from "@/lib/types";
import { acceptTerms, cancelTransfer, checkIn, counter, markArrived, saveNotes, schedulePickup, sendReminder, textsOff, textsOn } from "./actions";
import { canText } from "@/lib/consent";
import { TERMS_VERSION } from "@/lib/legal";
import { formatDay, localDate } from "@/lib/dates";
import { NICS_LABEL, NICS_RESULTS, idCheckLabel, pickupCheck } from "@/lib/safety";
import { StaffHeader } from "@/components/StaffHeader";
import { CopyLink } from "@/components/CopyLink";
import { bookingLink } from "@/lib/links";
import { customerPagesProblem } from "@/lib/customer-pages";
import { CustomerPagesWarning } from "@/components/CustomerPagesWarning";
import { SendYourself } from "@/components/SendYourself";
import { emailIsConnected, smsIsConnected } from "@/lib/notify";
import { connectionNote, noticeStatusLabel } from "@/lib/notify/outcome";
import { linesFor, loadBookTodos } from "@/lib/book-data";
import { ReadError, allRows, rowsIn } from "@/lib/supabase/paged";
import { DISPOSED_KIND_SHORT } from "@/lib/book";

export const metadata: Metadata = { title: "Transfer desk" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FILTERS = {
  open: { label: "Open", test: (t: Transfer) => !["done", "cancelled"].includes(t.status) },
  expected: { label: "Expected", test: (t: Transfer) => t.status === "expected" },
  shelf: { label: "On the shelf", test: (t: Transfer) => t.status === "arrived" || t.status === "scheduled" },
  attention: { label: "Needs attention", test: (t: Transfer) => needsAttention(t) },
  done: { label: "Picked up", test: (t: Transfer) => t.status === "done" },
} as const;
type FilterKey = keyof typeof FILTERS;

export default async function Dashboard({ searchParams }: {
  searchParams: Promise<{ store?: string; f?: string; q?: string; t?: string; msg?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const v4 = hasUpdate4(store);
  const customerCheck = customerPagesProblem(store.slug); // runs while the desk loads its own data
  const bookOn = hasUpdate6(store) && !!store.book_enabled;
  // The book's to-dos are a side note on the desk: if they can't be read, the desk still opens and says so.
  const todoCheck = bookOn ? loadBookTodos(db, store).catch(() => null) : Promise.resolve([]);
  // Every open transfer, however many and however old, so none drops off the desk or its counts;
  // and the ones finished most recently (picked up or cancelled in the last 90 days).
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [openRows, closed] = await Promise.all([
    allRows<Transfer>((a, b) => db.from("transfers").select("*").eq("store_id", store.id)
      .in("status", ["expected", "arrived", "scheduled"]).order("booked_at", { ascending: false }).order("id").range(a, b), 5),
    db.from("transfers").select("*").eq("store_id", store.id).in("status", ["done", "cancelled"])
      .gte("updated_at", since).order("updated_at", { ascending: false }).limit(500),
  ]);
  if (closed.error) throw new ReadError();
  const byId = new Map([...openRows, ...((closed.data ?? []) as Transfer[])].map((t) => [t.id, t]));
  const all = [...byId.values()].sort((x, y) => Date.parse(y.booked_at) - Date.parse(x.booked_at) || x.id.localeCompare(y.id));
  // ?t= opens one transfer at the top of the desk: from a search, a link elsewhere in Caliber,
  // or after working on it. Older transfers that the desk no longer lists are loaded too.
  const pinId = sp.t && UUID.test(sp.t) ? sp.t : null;
  let pinned = pinId ? all.find((t) => t.id === pinId) ?? null : null;
  if (pinId && !pinned) {
    const { data: one, error } = await db.from("transfers").select("*").eq("store_id", store.id).eq("id", pinId).maybeSingle();
    if (error) throw new ReadError();
    pinned = (one as Transfer | null) ?? null;
  }
  const loaded = pinned && !all.some((t) => t.id === pinned.id) ? [pinned, ...all] : all;
  type Notice = { transfer_id: string; channel: string; body: string; status: string; error: string | null; sent_at: string };
  const [customerProblem, todos, bookLines, noticeRows] = await Promise.all([
    customerCheck, todoCheck,
    bookOn ? linesFor(db, store.id, "transfer_id", loaded.filter((t) => t.status !== "expected").map((t) => t.id)) : Promise.resolve([] as BookEntry[]),
    // The texts and emails sent about these transfers: null if they couldn't be loaded.
    rowsIn<Notice>(loaded.map((t) => t.id), (batch) =>
      db.from("notices").select("transfer_id, channel, body, status, error, sent_at").eq("store_id", store.id)
        .in("transfer_id", batch).order("sent_at", { ascending: false }).limit(1000)),
  ]);
  const noticesBy = new Map<string, Notice[]>();
  for (const n of noticeRows ?? []) noticesBy.set(n.transfer_id, [...(noticesBy.get(n.transfer_id) ?? []), n]);
  const linesOf = (id: string) => bookLines.filter((l) => l.transfer_id === id);
  const todoFor = (t: Transfer) => todos?.find((x) => x.key === `t-${t.id}`);
  const overdueTodos = (todos ?? []).filter((x) => x.overdue).length;
  // A demo store never sends, and its banner says so, so the connection note would only confuse.
  const sendingNote = store.is_demo ? null : connectionNote(smsIsConnected(), emailIsConnected());
  const noticesFor = (id: string) => noticesBy.get(id) ?? [];
  const stamp = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const f: FilterKey = sp.f && sp.f in FILTERS ? (sp.f as FilterKey) : "open";
  const q = (sp.q ?? "").toLowerCase().trim();
  const rows = all.filter(FILTERS[f].test).filter((t) => !q ||
    [t.number, t.customer_name, t.customer_phone, t.item_description, t.tracking].join(" ").toLowerCase().includes(q))
    .filter((t) => t.id !== pinned?.id);
  const count = (k: FilterKey) => all.filter(FILTERS[k].test).length;
  const tz = store.timezone;
  const today = localDate(tz);
  const slots = upcomingSlots(store.pickup_hours, tz);
  const s = store.id;
  const link = (k: FilterKey) => `/dashboard?store=${s}&f=${k}`;
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso));
  const textsLabel = (t: Transfer) =>
    canText(t) ? `Texts on since ${day(t.sms_consent_at!)}`
    : t.sms_opted_out_at ? `Texts off: customer opted out ${day(t.sms_opted_out_at)}`
    : t.customer_email ? "Texts off: no opt-in. Updates go by email."
    : "Texts off: no opt-in and no email. Call the customer.";

  /** One transfer as a card; open when it is the one being worked on. */
  const card = (t: Transfer, open = false) => {
    const late = needsAttention(t);
    const age = ageLabel(t);
    const denied = t.nics_result === "denied" && !["done", "cancelled"].includes(t.status);
    const check = pickupCheck(t, { allowDefaultProceed: !!store.allow_default_proceed, today });
    const lines = bookOn ? linesOf(t.id) : [];
    const openLines = lines.filter((l) => !l.disposed_on);
    const needsLine = bookOn && lines.length === 0;
    return (
      <details key={t.id} className="card" open={open}>
        <summary className="row">
          <span className={`pill ${late ? "late" : t.status}`}>{late ? "Needs attention" : STATUS_LABEL[t.status]}</span>
          {denied && <span className="pill late">Do not transfer</span>}
          {bookOn && todoFor(t) && <span className={`pill${todoFor(t)!.overdue ? " late" : ""}`}>{todoFor(t)!.overdue ? "Book entry overdue" : "Not in book yet"}</span>}
          <b>#{t.number} {t.customer_name}</b>
          <span>{t.item_description}</span>
          <span className="muted">{age}{t.pickup_at && t.status === "scheduled" ? ` · ${formatSlot(t.pickup_at, tz)}` : ""}</span>
        </summary>
        <div className="two" style={{ marginTop: 12 }}>
          <div>
            <p>{formatUsPhone(t.customer_phone)}{t.customer_email ? ` · ${t.customer_email}` : ""}</p>
            <p className="muted">{t.firearm_type === "handgun" ? "Handgun" : "Long gun"} · {t.source ?? "Source not given"} · {t.tracking ?? "No tracking yet"}</p>
            <p className="muted">Fee ${(t.fee_cents / 100).toFixed(2)} {t.fee_paid ? "paid" : "due at pickup"}</p>
            <div className="row">
              <span className="muted">{textsLabel(t)}</span>
              {!["done", "cancelled"].includes(t.status) && (
                <form action={(canText(t) ? textsOff : textsOn).bind(null, s, t.id)}>
                  <button className="alt" type="submit" style={{ minHeight: 32, padding: "4px 12px", fontSize: 13 }}>
                    {canText(t) ? "Stop texts" : "Customer asked for texts"}
                  </button>
                </form>
              )}
            </div>
            {!["done", "cancelled"].includes(t.status) && (
              <SendYourself label="Customer's order page" link={trackingLink(t)} message={manualNotice(store, t)}
                phone={t.customer_phone} textsOk={canText(t)} />
            )}
            <form action={saveNotes.bind(null, s, t.id)} className="stack" style={{ marginTop: 12 }}>
              <div><label htmlFor={`notes-${t.id}`}>Notes</label>
                <textarea id={`notes-${t.id}`} name="notes" rows={2} maxLength={2000} defaultValue={t.notes ?? ""} placeholder="Box damage, customer requests, anything staff should know" /></div>
              <div><button className="alt" type="submit">Save notes</button></div>
            </form>
            <h3 style={{ fontSize: 15, marginTop: 16 }}>Messages</h3>
            {noticeRows === null ? <p className="err">Couldn&apos;t load the messages just now. Reload the page to see them.</p>
              : noticesFor(t.id).length === 0 ? <p className="muted">None yet.</p> : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {noticesFor(t.id).map((n, i) => (
                  <li key={i} className="muted" style={{ padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                    <b style={{ color: "var(--ink)" }}>{stamp(n.sent_at)} · {n.channel === "sms" ? "Text" : "Email"}</b>
                    {n.status !== "sent" && <span className="err"> · {noticeStatusLabel(n)}</span>}<br />{n.body}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            {bookOn && (lines.length > 0 || todoFor(t) || t.status === "arrived" || t.status === "scheduled") && (
              <div className="book-status">
                <h3 style={{ fontSize: 15, margin: "0 0 6px" }}>Bound book</h3>
                {lines.length === 0 ? (
                  <p className="row" style={{ margin: "0 0 12px" }}>
                    <span className={todoFor(t)?.overdue ? "err" : "muted"}>
                      Not in the book yet{todoFor(t)?.due ? `. ${todoFor(t)!.overdue ? "Was due" : "Due"} ${formatDay(todoFor(t)!.due!)}` : ""}.
                    </span>
                    <Link className="btn small" href={`/dashboard/book/new?store=${s}&transfer=${t.id}`}>Log in bound book</Link>
                  </p>
                ) : (
                  <ul style={{ listStyle: "none", padding: 0, margin: "0 0 12px" }}>
                    {lines.map((l) => (
                      <li key={l.id}>
                        <Link href={`/dashboard/book/${l.id}?store=${s}`}>Line {l.number}</Link>: {l.manufacturer} {l.model}, serial <span className="serial">{l.serial}</span>
                        <span className="muted"> · {l.disposed_on && l.disposed_kind ? `${DISPOSED_KIND_SHORT[l.disposed_kind]} ${formatDay(l.disposed_on)}` : "On hand"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {t.status === "expected" && (
              <form action={markArrived.bind(null, s, t.id)}><button type="submit">Mark arrived and notify</button></form>
            )}
            {(t.status === "arrived" || t.status === "scheduled") && (
              <>
                <form action={schedulePickup.bind(null, s, t.id)} className="row" style={{ marginBottom: 12 }}>
                  <select name="slot" aria-label="Pickup time">{slots.map((d) => <option key={d.toISOString()} value={d.toISOString()}>{formatSlot(d, tz)}</option>)}</select>
                  <button className="alt" type="submit">Book pickup</button>
                </form>
                {v4 ? (
                  <form action={counter.bind(null, s, t.id)} className="stack counter">
                    <label className="check"><input type="checkbox" name="id_checked" defaultChecked={t.checklist.id_checked} />{idCheckLabel(t.firearm_type)}</label>
                    <label className="check"><input type="checkbox" name="form_4473_done" defaultChecked={t.checklist.form_4473_done} />Form 4473 completed and signed by the buyer</label>
                    <fieldset className="nics">
                      <legend>Background check</legend>
                      <div className="two">
                        <div><label htmlFor={`nr-${t.id}`}>Result</label>
                          <select id={`nr-${t.id}`} name="nics_result" defaultValue={t.nics_result ?? ""}>
                            <option value="">Not run yet</option>
                            {NICS_RESULTS.map((r) => <option key={r} value={r}>{NICS_LABEL[r]}</option>)}
                          </select></div>
                        <div><label htmlFor={`nc-${t.id}`}>First contacted NICS on</label>
                          <input id={`nc-${t.id}`} type="date" name="nics_contacted_on" max={today} defaultValue={t.nics_contacted_on ?? ""} /></div>
                      </div>
                      <div><label htmlFor={`nt-${t.id}`}>Transfer date NICS gave (delayed only)</label>
                        <input id={`nt-${t.id}`} type="date" name="nics_transfer_date" defaultValue={t.nics_transfer_date ?? ""} style={{ maxWidth: 220 }} /></div>
                      <p className={`check-status ${check.tone}`} role="status">{check.message}</p>
                    </fieldset>
                    {bookOn && openLines.length > 0 && (
                      <fieldset className="nics">
                        <legend>Bound book</legend>
                        <label className="check"><input type="checkbox" name="serial_match" required />
                          <span>The serial number on the firearm matches the book: {openLines.map((l, i) => (
                            <span key={l.id}>{i ? ", " : ""}<span className="serial">{l.serial}</span> (line {l.number})</span>
                          ))}</span></label>
                        <div><label htmlFor={`bn-${t.id}`}>Buyer&apos;s name, as on the 4473</label>
                          <input id={`bn-${t.id}`} name="buyer_name" required maxLength={160} defaultValue={t.customer_name} autoComplete="off" /></div>
                        {store.book_numbered_4473 && (
                          <div><label htmlFor={`bf-${t.id}`}>4473 number</label>
                            <input id={`bf-${t.id}`} name="form4473" required maxLength={40} autoComplete="off" style={{ maxWidth: 220 }} /></div>
                        )}
                        <div><label htmlFor={`ba-${t.id}`}>Buyer&apos;s address{store.book_numbered_4473 ? " (optional with a 4473 number)" : ""}</label>
                          <textarea id={`ba-${t.id}`} name="buyer_address" rows={2} maxLength={300} required={!store.book_numbered_4473}
                            placeholder="Street, town, state" autoComplete="off" /></div>
                        <p className="muted" style={{ margin: 0 }}>Completing the pickup writes the sale in the bound book.</p>
                      </fieldset>
                    )}
                    {bookOn && lines.length > 0 && openLines.length === 0 && (
                      <p className="muted" style={{ margin: 0 }}>The bound book already shows where this firearm went.</p>
                    )}
                    {needsLine && !denied && (
                      <p className="err" style={{ margin: 0 }}>Log this firearm in the bound book before the pickup.</p>
                    )}
                    <div className="row">
                      {!denied && !needsLine && <button type="submit" name="intent" value="complete">Complete pickup</button>}
                      {!denied && needsLine && <Link className="btn" href={`/dashboard/book/new?store=${s}&transfer=${t.id}`}>Log in bound book</Link>}
                      <button className="alt" type="submit" name="intent" value="save" formNoValidate>Save</button>
                    </div>
                  </form>
                ) : (
                  <form action={counter.bind(null, s, t.id)}>
                    <label className="check"><input type="checkbox" name="id_checked" defaultChecked={t.checklist.id_checked} />Valid photo ID matches the order</label>
                    <label className="check"><input type="checkbox" name="form_4473_done" defaultChecked={t.checklist.form_4473_done} />Form 4473 completed</label>
                    <label className="check"><input type="checkbox" name="background_proceed" defaultChecked={t.checklist.background_proceed} />Background check: proceed</label>
                    <div className="row">
                      <button type="submit" name="intent" value="complete">Complete pickup</button>
                      <button className="alt" type="submit" name="intent" value="save">Save checklist</button>
                    </div>
                  </form>
                )}
                <form action={sendReminder.bind(null, s, t.id)} style={{ marginTop: 8 }}><button className="alt" type="submit">Send reminder</button></form>
              </>
            )}
            {!["done", "cancelled"].includes(t.status) && (
              <form action={cancelTransfer.bind(null, s, t.id)} style={{ marginTop: 8 }}><button className="alt" type="submit">Cancel transfer</button></form>
            )}
            {t.status === "done" && <p className="muted">Picked up {new Date(t.completed_at!).toLocaleDateString("en-US", { timeZone: tz })}{t.nics_result ? ` · background check: ${NICS_LABEL[t.nics_result]}` : ""}. The Form 4473 and NICS records stay in your compliance system.</p>}
          </div>
        </div>
      </details>
    );
  };

  return (
    <>
      <StaffHeader ctx={ctx} current="desk" />
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div><h1>Transfer desk</h1><p className="muted">{store.name}<br /><CopyLink label="Customer booking page:" url={bookingLink(store)} /></p>
            <div className="row">
              <Link className="btn alt" href={`/dashboard/new?store=${s}`}>New transfer</Link>
              {canManage(role) && <Link className="btn alt" href={`/dashboard/export?store=${s}`}>Export CSV</Link>}
            </div></div>
          <form action={checkIn.bind(null, s)} className="row">
            <input name="code" placeholder="Scan tracking or order number" aria-label="Tracking or order number" autoFocus autoComplete="off" style={{ width: 280 }} />
            <button type="submit">Check in</button>
          </form>
        </div>
        {customerProblem && <CustomerPagesWarning problem={customerProblem} canFix={canManage(role)} />}
        {sendingNote && <p className="panel note" role="note">{sendingNote}</p>}
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {pinId && !pinned && <p className="panel note" role="note">That transfer isn&apos;t at {store.name}. It may be at another of your stores.</p>}
        {pinned && <section className="pinned" aria-label={`Transfer #${pinned.number}`}>{card(pinned, true)}</section>}
        {todos === null && (
          <p className="panel alert" role="note">
            <b>Bound book:</b> Caliber couldn&apos;t check which firearms still need writing in the book just now. Reload the page to try again.
          </p>
        )}
        {todos && todos.length > 0 && (
          <p className={overdueTodos ? "panel alert" : "panel note"} role="note">
            <b>Bound book:</b> {todos.length} firearm{todos.length === 1 ? " needs" : "s need"} writing in the book
            {overdueTodos ? <span className="err"> ({overdueTodos} overdue)</span> : null}.{" "}
            <Link href={`/dashboard/book?store=${s}`}>Open the to-do list</Link>
          </p>
        )}
        {role === "owner" && store.terms_version !== TERMS_VERSION && (
          <form action={acceptTerms.bind(null, s)} className="card stack">
            <b>Please accept Caliber&apos;s Terms for {store.name}</b>
            <label className="check"><input type="checkbox" name="agree" required />
              <span>I agree to the <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link> for this store.</span></label>
            <div><button type="submit">Accept</button></div>
          </form>
        )}

        <div className="stats">
          <div><b>{count("expected")}</b><span className="muted">Expected</span></div>
          <div><b>{count("shelf")}</b><span className="muted">On the shelf</span></div>
          <div><b>{all.filter((t) => t.status === "scheduled").length}</b><span className="muted">Pickups booked</span></div>
          <div><b className={count("attention") ? "err" : ""}>{count("attention")}</b><span className="muted">Need attention</span></div>
        </div>

        <nav className="row" aria-label="Filter">
          {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
            <Link key={k} className={k === f ? "btn" : "btn alt"} aria-current={k === f ? "true" : undefined} href={link(k)}>{FILTERS[k].label} ({count(k)})</Link>
          ))}
          <form className="row" style={{ marginLeft: "auto" }}>
            <input type="hidden" name="store" value={s} /><input type="hidden" name="f" value={f} />
            <input name="q" defaultValue={sp.q} placeholder="Search name, model, tracking" aria-label="Search" style={{ width: 240 }} />
          </form>
        </nav>

        <div style={{ marginTop: 16 }}>
          {rows.length === 0 && !pinned && <p className="muted">Nothing here. Try another filter, or share your booking page with customers.</p>}
          {rows.map((t) => card(t))}
        </div>
      </main>
    </>
  );
}
