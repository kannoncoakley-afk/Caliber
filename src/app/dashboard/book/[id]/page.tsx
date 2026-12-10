import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import {
  DISPOSED_KINDS, DISPOSED_KIND_LABEL, DISPOSED_KIND_SHORT, FIELD_LABEL, acquisitionDue, asFirstEntered, disposedToDetail,
  dispositionDue, lateFlags, openWeekdays, receivedFrom, type CorrectableField,
} from "@/lib/book";
import { teamEmails } from "@/lib/book-data";
import { hasUpdate6, type BookCorrection, type BookEntry, type DisposedKind } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { KeepForm } from "@/components/KeepForm";
import { DisposeFields } from "../BookFields";
import { correctLine, disposeLine } from "../actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Bound book line" };
export const dynamic = "force-dynamic";

const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", letterSpacing: ".04em" };

export default async function Line({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ store?: string; msg?: string; view?: string; kind?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  if (!hasUpdate6(store) || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: current, error } = await db.from("book_entries").select("*").eq("id", id).eq("store_id", s).maybeSingle<BookEntry>();
  if (error) throw new ReadError();
  if (!current) notFound();
  const { data: cs } = await db.from("book_corrections").select("*").eq("entry_id", id).order("id");
  const corrections = (cs ?? []) as BookCorrection[];
  const firstView = sp.view === "first" && corrections.length > 0;
  const e = firstView ? asFirstEntered(current, corrections) : current;
  const who = await teamEmails(db, s);
  const person = (uid: string | null) => (uid ? who.get(uid) ?? "Former staff member" : "Unknown");
  const today = localDate(store.timezone);
  const open = openWeekdays(store.pickup_hours);
  const late = lateFlags(current, store.timezone, open);
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const [transfer, ticket, item] = await Promise.all([
    current.transfer_id ? db.from("transfers").select("id, number, customer_name").eq("id", current.transfer_id).maybeSingle() : null,
    current.ticket_id ? db.from("work_tickets").select("id, number, customer_name").eq("id", current.ticket_id).maybeSingle() : null,
    current.item_id ? db.from("inventory_items").select("id, name").eq("id", current.item_id).maybeSingle() : null,
  ]);
  const fromTicket = current.ticket_id != null;
  const field = (f: CorrectableField, v: string | null, wide = false) => (
    <div style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <label htmlFor={`c-${f}`}>{FIELD_LABEL[f]}</label>
      {f.endsWith("_address")
        ? <textarea id={`c-${f}`} name={f} rows={2} maxLength={300} defaultValue={v ?? ""} />
        : <input id={`c-${f}`} name={f} type={f.endsWith("_on") ? "date" : "text"} defaultValue={v ?? ""} max={f.endsWith("_on") ? today : undefined} autoComplete="off" />}
    </div>
  );

  return (
    <>
      <StaffHeader ctx={ctx} current="book" />
      <main style={{ maxWidth: 900 }}>
        <p><Link href={`/dashboard/book?store=${s}`}>← Bound book</Link></p>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div>
            <h1>Line {current.number}</h1>
            <div className="row">
              {current.disposed_kind ? <span className="pill done">{DISPOSED_KIND_SHORT[current.disposed_kind]}</span> : <span className="pill arrived">On hand</span>}
              {late.acquisition && <span className="pill late">Logged late</span>}
              {late.disposition && <span className="pill late">Disposition late</span>}
              {corrections.length > 0 && <span className="pill">Corrected {corrections.length === 1 ? "once" : `${corrections.length} times`}</span>}
              {current.brought_forward && <span className="pill">Brought forward</span>}
            </div>
          </div>
          {corrections.length > 0 && (
            <nav className="row" aria-label="View">
              <Link className={firstView ? "btn alt small" : "btn small"} href={`/dashboard/book/${id}?store=${s}`} aria-current={!firstView ? "true" : undefined}>As corrected</Link>
              <Link className={firstView ? "btn small" : "btn alt small"} href={`/dashboard/book/${id}?store=${s}&view=first`} aria-current={firstView ? "true" : undefined}>As first written</Link>
            </nav>
          )}
        </div>
        {sp.msg && <p className="panel" role="status" style={{ marginTop: 16 }}>{sp.msg}</p>}
        {firstView && <p className="panel note">Showing this line as it was first written, before any corrections.</p>}

        <div className="report-grid" style={{ marginTop: 16 }}>
          <section className="card stack tight">
            <h2>The firearm</h2>
            <p><b>{e.manufacturer}</b>{e.importer ? <> · imported by {e.importer}</> : null}</p>
            <p>Model {e.model} · {e.type} · {e.caliber}</p>
            <p>Serial <b style={mono}>{e.serial}</b></p>
          </section>
          <section className="card stack tight">
            <h2>Received {formatDay(e.acquired_on)}</h2>
            <p style={{ whiteSpace: "pre-line" }}>From {receivedFrom(e).join("\n")}</p>
            {e.brought_forward && <p className="muted">Brought forward from: {e.brought_forward}</p>}
            <p className="muted">Written {when(current.entered_at)} by {person(current.entered_by)}.
              {late.acquisition ? ` Due by ${formatDay(acquisitionDue(current.acquired_on, open))}: logged late.` : ""}</p>
          </section>
        </div>

        <section className="card stack tight" id="dispose">
          {e.disposed_on && e.disposed_kind ? (
            <>
              <h2>{DISPOSED_KIND_SHORT[e.disposed_kind]} {formatDay(e.disposed_on)}</h2>
              <p>{DISPOSED_KIND_LABEL[e.disposed_kind]}</p>
              <p style={{ whiteSpace: "pre-line" }}>To <b>{e.disposed_to_name}</b>{disposedToDetail(e).length ? `\n${disposedToDetail(e).join("\n")}` : ""}</p>
              {current.disposed_entered_at && (
                <p className="muted">Written {when(current.disposed_entered_at)} by {person(current.disposed_entered_by)}.
                  {late.disposition && current.disposed_on ? ` Due by ${formatDay(dispositionDue(current.disposed_on))}: written late.` : ""}</p>
              )}
            </>
          ) : current.disposed_on ? (
            <><h2>Disposition</h2><p className="muted">This line had no disposition when first written.</p></>
          ) : (
            <>
              <h2>Record where it went</h2>
              <p className="muted">Due within 7 days. A transfer&apos;s pickup on the desk records this for you.</p>
              <KeepForm action={disposeLine.bind(null, s, id)} className="stack" submit="Record disposition" busy="Saving…">
                <DisposeFields today={today} minDate={current.acquired_on} numbered4473={!!store.book_numbered_4473}
                  d={fromTicket
                    ? { kind: "return", name: current.acquired_from_name, address: current.acquired_from_address ?? "", license: current.acquired_from_license ?? "" }
                    : { kind: DISPOSED_KINDS.includes(sp.kind as DisposedKind) ? sp.kind as DisposedKind : "sale", name: "", address: "", license: "" }} />
              </KeepForm>
            </>
          )}
        </section>

        {(transfer?.data || ticket?.data || item?.data) && (
          <p className="muted">
            {transfer?.data && <>From <Link href={`/dashboard?store=${s}&t=${transfer.data.id}`}>transfer #{transfer.data.number}</Link> for {transfer.data.customer_name}. </>}
            {ticket?.data && <>From <Link href={`/dashboard/tickets/${ticket.data.id}?store=${s}`}>service ticket #{ticket.data.number}</Link> for {ticket.data.customer_name}. </>}
            {item?.data && <>Inventory item: <Link href={`/dashboard/inventory/${item.data.id}?store=${s}`}>{item.data.name}</Link>.</>}
          </p>
        )}
        {current.note && <p className="muted">Note: {current.note}</p>}

        <section className="card" style={{ marginTop: 16 }}>
          <h2>History</h2>
          {corrections.length === 0 ? <p className="muted">No corrections. A correction keeps the original values, who changed them and why.</p> : (
            <ul className="log-list">
              {corrections.map((c) => (
                <li key={c.id}>
                  <b>{when(c.at)}</b> · {person(c.actor)} · &ldquo;{c.reason}&rdquo;
                  {Object.keys(c.after).filter((f) => f !== "disposed_entered_by").map((f) => (
                    <div key={f} className="muted">
                      {FIELD_LABEL[f as CorrectableField] ?? f}: {f === "disposed_entered_at" && c.before[f] ? when(String(c.before[f])) : String(c.before[f] ?? "(blank)")} → {f === "disposed_entered_at" ? "(removed)" : String(c.after[f] ?? "(blank)")}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </section>

        {canManage(role) ? (
          <details className="card" style={{ marginTop: 16 }}>
            <summary><b>Correct this line</b> <span className="muted">· owners and managers</span></summary>
            <div>
              <p className="muted">Change only what&apos;s wrong and say why. The values you replace stay in the history, and the book can still be shown as first written.</p>
              <KeepForm action={correctLine.bind(null, s, id)} className="stack" submit="Save correction" busy="Saving…">
                <div className="two">
                  {field("manufacturer", current.manufacturer)}{field("importer", current.importer)}
                  {field("model", current.model)}{field("serial", current.serial)}
                  {field("type", current.type)}{field("caliber", current.caliber)}
                  {field("acquired_on", current.acquired_on)}{field("acquired_from_name", current.acquired_from_name)}
                  {field("acquired_from_license", current.acquired_from_license)}{field("acquired_from_address", current.acquired_from_address)}
                  {current.brought_forward && field("brought_forward", current.brought_forward)}
                  {field("note", current.note)}
                </div>
                {current.disposed_on && (
                  <>
                    <h3>Disposition</h3>
                    <div className="two">
                      {field("disposed_on", current.disposed_on)}
                      <div><label htmlFor="c-disposed_kind">{FIELD_LABEL.disposed_kind}</label>
                        <select id="c-disposed_kind" name="disposed_kind" defaultValue={current.disposed_kind ?? "sale"}>
                          {Object.entries(DISPOSED_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select></div>
                      {field("disposed_to_name", current.disposed_to_name)}{field("disposed_to_license", current.disposed_to_license)}
                      {field("disposed_to_address", current.disposed_to_address)}{field("disposed_4473", current.disposed_4473)}
                    </div>
                    <label className="check"><input type="checkbox" name="remove_disposition" /> Remove this disposition: it was recorded in error, and the firearm is still here</label>
                  </>
                )}
                <div><label htmlFor="reason">Why (required)</label>
                  <input id="reason" name="reason" required minLength={3} maxLength={500} placeholder="Serial misread at check-in" /></div>
              </KeepForm>
            </div>
          </details>
        ) : <p className="muted" style={{ marginTop: 16 }}>Something wrong in this line? An owner or manager can correct it. The original stays on record.</p>}
      </main>
    </>
  );
}
