import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { formatUsPhone } from "@/lib/phone";
import { canText } from "@/lib/consent";
import { RETURN_RULE, TICKET_CATEGORY_LABEL, TICKET_STATUS_LABEL, bookReminder, daysWaiting, isClosed, isOverdue, nextStatuses } from "@/lib/tickets";
import { manualTicketNotice, ticketLink } from "@/lib/ticket-notices";
import { noticeStatusLabel } from "@/lib/notify/outcome";
import { SendYourself } from "@/components/SendYourself";
import { hasUpdate4, hasUpdate6, type BookEntry, type InventoryItem, type TicketEvent, type WorkTicket } from "@/lib/types";
import { linesFor } from "@/lib/book-data";
import { DISPOSED_KIND_SHORT } from "@/lib/book";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { addTicketNote, cancelTicket, markLogged, remindTicket, returnTicket, saveTicketDetails, setTicketStatus, ticketTexts, addTicketPart } from "../actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Service ticket" };
export const dynamic = "force-dynamic";

const BUTTON: Partial<Record<WorkTicket["status"], string>> = {
  in_progress: "Start work",
  waiting_parts: "Waiting on parts",
  ready: "Mark ready and notify",
};

export default async function TicketPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ store?: string; msg?: string; error?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store } = ctx;
  const s = store.id;
  if (!hasUpdate4(store)) return (<><StaffHeader ctx={ctx} current="tickets" /><main><Update4Notice what="Service tickets" /></main></>);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: t, error } = await db.from("work_tickets").select("*").eq("id", id).eq("store_id", s).maybeSingle<WorkTicket>();
  if (error) throw new ReadError();
  if (!t) notFound();
  const bookOn = hasUpdate6(store) && !!store.book_enabled;
  const [{ data: ev }, { data: team }, { data: parts }, { data: notices }, lines] = await Promise.all([
    db.from("ticket_events").select("*").eq("ticket_id", id).order("at", { ascending: true }).limit(500),
    db.rpc("store_team", { p_store: s }),
    db.from("inventory_items").select("id, name, quantity, kind").eq("store_id", s).eq("archived", false)
      .neq("kind", "firearm").gt("quantity", 0).order("name").limit(500),
    db.from("notices").select("channel, body, status, error, sent_at").eq("ticket_id", id).order("sent_at", { ascending: false }).limit(50),
    bookOn ? linesFor(db, s, "ticket_id", [id]) : Promise.resolve([] as BookEntry[]),
  ]);
  const events = (ev ?? []) as TicketEvent[];
  const members = (team ?? []) as { user_id: string; email: string }[];
  const who = new Map(members.map((m) => [m.user_id, m.email]));
  const tz = store.timezone;
  const today = localDate(tz);
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const closed = isClosed(t.status);
  const book = bookOn ? null : bookReminder(t, today, tz);
  // With the electronic book on, the ticket shows its line, or asks for one.
  const overnight = localDate(tz, new Date(t.received_at)) < (t.closed_at ? localDate(tz, new Date(t.closed_at)) : today);
  const needsLine = bookOn && t.is_firearm && lines.length === 0 && overnight;
  const openLines = lines.filter((l) => !l.disposed_on);
  const logHref = `/dashboard/book/new?store=${s}&ticket=${t.id}`;
  const money = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
  const eventText = (e: TicketEvent) =>
    e.kind === "created" ? "Ticket opened"
    : e.kind === "status" ? `Status: ${TICKET_STATUS_LABEL[e.body as WorkTicket["status"]] ?? e.body}`
    : e.kind === "assigned" ? `Assigned to ${e.body}`
    : e.body ?? "";

  return (
    <>
      <StaffHeader ctx={ctx} current="tickets" />
      <main>
        <p><Link href={`/dashboard/tickets?store=${s}`}>← Tickets</Link></p>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div>
            <p className="muted" style={{ margin: 0 }}>Service ticket #{t.number} · {TICKET_CATEGORY_LABEL[t.category]}</p>
            <h1>{t.item_description}</h1>
            <p className="row" style={{ margin: 0 }}>
              <span className={`pill ${isOverdue(t, today) ? "late" : t.status === "ready" ? "arrived" : t.status === "picked_up" ? "done" : ""}`}>
                {isOverdue(t, today) ? "Overdue" : TICKET_STATUS_LABEL[t.status]}</span>
              {t.status === "ready" && daysWaiting(t) > 0 && <span className="muted">{daysWaiting(t)} days waiting for pickup</span>}
            </p>
          </div>
          <Link className="btn alt" href={`/dashboard/tickets/${t.id}/print?store=${s}`}>Print tag</Link>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {sp.error && <p className="err" role="alert">{sp.error}</p>}
        {book && (
          <form action={markLogged.bind(null, s, t.id)} className={`card row ${book.tone === "alert" ? "alert-card" : ""}`} style={{ justifyContent: "space-between" }}>
            <span>{book.text}</span>
            <button className="alt" type="submit">It&apos;s logged in the book</button>
          </form>
        )}
        {bookOn && t.is_firearm && (lines.length > 0 ? (
          <section className="card">
            <b>Bound book</b>
            <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0" }}>
              {lines.map((l) => (
                <li key={l.id}>
                  <Link href={`/dashboard/book/${l.id}?store=${s}`}>Line {l.number}</Link>: {l.manufacturer} {l.model}, serial <span className="serial">{l.serial}</span>
                  <span className="muted"> · {l.disposed_on && l.disposed_kind ? `${DISPOSED_KIND_SHORT[l.disposed_kind]} ${formatDay(l.disposed_on)}` : "On hand"}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : (needsLine || !closed) && (
          <section className={`card row ${needsLine ? "alert-card" : ""}`} style={{ justifyContent: "space-between" }}>
            <span>{needsLine
              ? closed ? "This firearm was kept overnight but never logged in the bound book. Log it, then record its return."
                : "Held overnight: this firearm must be in the bound book."
              : "If this firearm stays overnight, log it in the bound book."}</span>
            <Link className={needsLine ? "btn" : "btn alt"} href={logHref}>Log in bound book</Link>
          </section>
        ))}

        <div className="two" style={{ alignItems: "start", marginTop: 16 }}>
          <section className="card stack">
            <h2>{t.customer_name}</h2>
            <p style={{ margin: 0 }}>{formatUsPhone(t.customer_phone)}{t.customer_email ? ` · ${t.customer_email}` : ""}</p>
            <p className="muted" style={{ margin: 0 }}>
              Dropped off {when(t.received_at)}{t.serial ? ` · serial ${t.serial}` : ""}{t.is_firearm ? " · firearm" : ""}
              {t.promised_on ? ` · promised ${t.promised_on}` : ""}
            </p>
            <p className="muted" style={{ margin: 0 }}>Estimate {formatMoney(t.estimate_cents)} · final {formatMoney(t.final_cents)}{t.paid ? " · paid" : ""}</p>
            <div className="row">
              <span className="muted">{canText(t) ? "Texts on" : t.sms_opted_out_at ? "Texts off: customer opted out" : t.customer_email ? "Texts off. Updates go by email." : "Texts off and no email: call the customer."}</span>
              {!closed && (
                <form action={ticketTexts.bind(null, s, t.id, !canText(t))}>
                  <button className="alt" type="submit" style={{ minHeight: 32, padding: "4px 12px", fontSize: 13 }}>{canText(t) ? "Stop texts" : "Customer asked for texts"}</button>
                </form>
              )}
            </div>
            <SendYourself label="Customer's status page" link={ticketLink(t)} message={manualTicketNotice(store, t)}
              phone={t.customer_phone} textsOk={canText(t)} />
          </section>

          <section className="card stack">
            <h2>Next step</h2>
            {closed ? <p className="muted">This ticket is {TICKET_STATUS_LABEL[t.status].toLowerCase()}{t.closed_at ? ` (${when(t.closed_at)})` : ""}.</p> : (
              <>
                <div className="row">
                  {nextStatuses(t.status).map((st) => (
                    <form key={st} action={setTicketStatus.bind(null, s, t.id, st)}>
                      <button className={st === "ready" ? undefined : "alt"} type="submit">{BUTTON[st] ?? TICKET_STATUS_LABEL[st]}</button>
                    </form>
                  ))}
                  {t.status === "ready" && <form action={remindTicket.bind(null, s, t.id)}><button className="alt" type="submit">Send reminder</button></form>}
                </div>
                <form className="stack" action={returnTicket.bind(null, s, t.id)} style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                  <b>Customer pickup</b>
                  {t.is_firearm && (
                    <label className="check"><input type="checkbox" name="id_checked" />
                      <span>Photo ID checked: this is the person who left it</span></label>
                  )}
                  {t.is_firearm && <p className="fine">{RETURN_RULE}</p>}
                  {openLines.length > 0 && <p className="fine">Returning it writes the return in the bound book (line {openLines.map((l) => l.number).join(", ")}), to {openLines[0].acquired_from_name}.</p>}
                  <div className="two">
                    <div><label htmlFor="final-r">Final amount ($)</label><input id="final-r" name="final" inputMode="decimal" defaultValue={money(t.final_cents ?? t.estimate_cents)} /></div>
                    <label className="check" style={{ alignSelf: "end" }}><input type="checkbox" name="paid" defaultChecked={t.paid} />Paid</label>
                  </div>
                  {needsLine ? (
                    <p className="row" style={{ margin: 0 }}><span className="err">Log it in the bound book before it goes back.</span>
                      <Link className="btn" href={logHref}>Log in bound book</Link></p>
                  ) : <div><button type="submit">Return to customer and close</button></div>}
                </form>
                <form action={cancelTicket.bind(null, s, t.id)}><button className="alt" type="submit">Cancel ticket (opened by mistake)</button></form>
              </>
            )}
          </section>
        </div>

        <div className="two" style={{ alignItems: "start" }}>
          <section className="card">
            <h2>Work log</h2>
            <ul className="log-list">
              {events.map((e) => (
                <li key={e.id} className={e.kind === "note" ? "note" : undefined}>
                  <span className="muted">{when(e.at)} · {e.actor ? who.get(e.actor) ?? "Former staff" : "System"}</span><br />{eventText(e)}
                </li>
              ))}
            </ul>
            <form className="stack" action={addTicketNote.bind(null, s, t.id)}>
              <div><label htmlFor="note">Add a note</label><textarea id="note" name="note" rows={2} maxLength={2000} placeholder="What you found, what you did, test-fire results" /></div>
              <div><button className="alt" type="submit">Add note</button></div>
            </form>
          </section>

          <section className="card stack">
            <h2>Parts used</h2>
            {(parts ?? []).length === 0 ? <p className="muted">No parts in stock to pick from. Add parts under <Link href={`/dashboard/inventory?store=${s}`}>Inventory</Link>.</p> : (
              <form className="stack" action={addTicketPart.bind(null, s, t.id)}>
                <div className="two">
                  <div><label htmlFor="item_id">Part from inventory</label>
                    <select id="item_id" name="item_id" required defaultValue="">
                      <option value="" disabled>Pick a part</option>
                      {((parts ?? []) as Pick<InventoryItem, "id" | "name" | "quantity">[]).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.quantity} on hand)</option>)}
                    </select></div>
                  <div><label htmlFor="qty">How many</label><input id="qty" name="qty" type="number" min={1} max={999} defaultValue={1} required /></div>
                </div>
                <div><button className="alt" type="submit">Use part</button></div>
              </form>
            )}
            <h3 style={{ fontSize: 15, marginTop: 8 }}>Messages</h3>
            {(notices ?? []).length === 0 ? <p className="muted">None yet.</p> : (
              <ul className="log-list">
                {((notices ?? []) as { channel: string; body: string; status: string; error: string | null; sent_at: string }[]).map((n, i) => (
                  <li key={i}><span className="muted">{when(n.sent_at)} · {n.channel === "sms" ? "Text" : "Email"}{n.status !== "sent" ? ` · ${noticeStatusLabel(n)}` : ""}</span><br />{n.body}</li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="card">
          <h2>Details</h2>
          <form className="stack" action={saveTicketDetails.bind(null, s, t.id)}>
            <div><label htmlFor="work_requested">Work requested</label><textarea id="work_requested" name="work_requested" rows={3} required maxLength={2000} defaultValue={t.work_requested} /></div>
            <div><label htmlFor="work_done">Work done</label><textarea id="work_done" name="work_done" rows={3} maxLength={4000} defaultValue={t.work_done ?? ""} placeholder="For the customer's receipt and your records" /></div>
            <div className="two">
              <div><label htmlFor="promised_on">Promised by</label><input id="promised_on" name="promised_on" type="date" defaultValue={t.promised_on ?? ""} /></div>
              <div><label htmlFor="assigned_to">Assigned to</label>
                <select id="assigned_to" name="assigned_to" defaultValue={t.assigned_to ?? ""}>
                  <option value="">Nobody</option>
                  {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.email}</option>)}
                </select></div>
            </div>
            <div className="two">
              <div><label htmlFor="estimate">Estimate ($)</label><input id="estimate" name="estimate" inputMode="decimal" defaultValue={money(t.estimate_cents)} /></div>
              <div><label htmlFor="final">Final ($)</label><input id="final" name="final" inputMode="decimal" defaultValue={money(t.final_cents)} /></div>
            </div>
            <div><label htmlFor="serial">Serial number</label><input id="serial" name="serial" maxLength={60} defaultValue={t.serial ?? ""} style={{ maxWidth: 320 }} /></div>
            <div className="row">
              <label className="check"><input type="checkbox" name="is_firearm" defaultChecked={t.is_firearm} />It&apos;s a firearm</label>
              {!bookOn && <label className="check"><input type="checkbox" name="logged_in_book" defaultChecked={t.logged_in_book} />Logged in the A&amp;D bound book</label>}
              <label className="check"><input type="checkbox" name="paid" defaultChecked={t.paid} />Paid</label>
            </div>
            <div><button type="submit">Save details</button></div>
          </form>
        </section>
      </main>
    </>
  );
}
