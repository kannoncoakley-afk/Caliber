import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { ADJUST_REASONS, ITEM_KIND_LABEL, LOST_STOLEN_STEPS, MOVE_REASON_LABEL, isAged, stockState } from "@/lib/inventory";
import { hasUpdate4, hasUpdate6, type BookEntry, type InventoryItem, type InventoryMove } from "@/lib/types";
import { linesFor } from "@/lib/book-data";
import { DISPOSED_KIND_SHORT, acquisitionDue, openWeekdays } from "@/lib/book";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { adjustStock, setArchived, setCount, updateItem } from "../actions";
import { ItemFields, NotBoundBook } from "../ItemFields";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Item" };
export const dynamic = "force-dynamic";

export default async function ItemPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ store?: string; msg?: string; error?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store } = ctx;
  const s = store.id;
  if (!hasUpdate4(store)) return (<><StaffHeader ctx={ctx} current="inventory" /><main><Update4Notice what="Inventory" /></main></>);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: item, error } = await db.from("inventory_items").select("*").eq("id", id).eq("store_id", s).maybeSingle<InventoryItem>();
  if (error) throw new ReadError();
  if (!item) notFound();
  const { data: moveRows } = await db.from("inventory_moves").select("*").eq("item_id", id).order("at", { ascending: false }).limit(200);
  const moves = (moveRows ?? []) as InventoryMove[];
  const { data: team } = await db.rpc("store_team", { p_store: s });
  const who = new Map(((team ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));
  const ticketIds = [...new Set(moves.map((m) => m.ticket_id).filter(Boolean))] as string[];
  const { data: tickets } = ticketIds.length ? await db.from("work_tickets").select("id, number").in("id", ticketIds) : { data: [] };
  const ticketNo = new Map((tickets ?? []).map((t: { id: string; number: number }) => [t.id, t.number]));
  const today = localDate(store.timezone);
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const lostStolen = moves.some((m) => m.reason === "lost_stolen");
  const st = stockState(item);
  const firearm = item.kind === "firearm";
  const bookOn = hasUpdate6(store) && !!store.book_enabled && firearm;
  // Its lines in the book: tied to this item, or else an on-hand line with the same serial.
  let lines: BookEntry[] = bookOn ? await linesFor(db, s, "item_id", [item.id]) : [];
  if (bookOn && lines.length === 0 && item.serial) {
    const { data, error: lineError } = await db.from("book_entries").select("*").eq("store_id", s).is("disposed_on", null)
      .ilike("serial", item.serial.replace(/[\\%_]/g, "\\$&")).limit(5);
    if (lineError) throw new ReadError();
    lines = (data ?? []) as BookEntry[];
  }
  const openLine = lines.find((l) => !l.disposed_on);
  const bookDue = acquisitionDue(item.received_on, openWeekdays(store.pickup_hours));
  const startedOn = store.book_started_at ? localDate(store.timezone, new Date(store.book_started_at)) : today;

  return (
    <>
      <StaffHeader ctx={ctx} current="inventory" />
      <main>
        <p><Link href={`/dashboard/inventory?store=${s}`}>← Inventory</Link></p>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div>
            <h1>{item.name}</h1>
            <p className="muted">{ITEM_KIND_LABEL[item.kind]}{item.serial ? ` · serial ${item.serial}` : ""}{item.archived ? " · archived" : ""}</p>
          </div>
          <div className="stats" style={{ margin: 0, minWidth: 320 }}>
            <div><b>{item.quantity}</b><span className="muted">On hand{!firearm && st !== "ok" ? (st === "out" ? " · out" : " · low") : ""}</span></div>
            <div><b>{formatMoney(item.price_cents)}</b><span className="muted">Price</span></div>
          </div>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {sp.error && <p className="err" role="alert">{sp.error}</p>}
        {lostStolen && firearm && (
          <div className="card alert-card" role="alert">
            <b>This firearm was recorded as lost or stolen.</b>
            <ul className="legal" style={{ margin: "6px 0 0" }}>{LOST_STOLEN_STEPS.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        {isAged(item, today) && <p className="panel">On the shelf since {item.received_on}. Consider a markdown to free up the cash.</p>}
        {bookOn && (lines.length > 0 ? (
          <section className={`card${item.quantity === 0 && openLine ? " alert-card" : ""}`}>
            <b>Bound book</b>
            <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0" }}>
              {lines.map((l) => (
                <li key={l.id}>
                  <Link href={`/dashboard/book/${l.id}?store=${s}`}>Line {l.number}</Link>: {l.manufacturer} {l.model}, serial <span className="serial">{l.serial}</span>
                  <span className="muted"> · {l.disposed_on && l.disposed_kind ? `${DISPOSED_KIND_SHORT[l.disposed_kind]} ${formatDay(l.disposed_on)}` : "On hand"}</span>
                </li>
              ))}
            </ul>
            {item.quantity === 0 && openLine && (
              <p className="row" style={{ margin: "8px 0 0" }}><span className="err">It&apos;s out of stock, but the book still shows it on hand.</span>
                <Link className="btn small" href={`/dashboard/book/${openLine.id}?store=${s}#dispose`}>Record where it went</Link></p>
            )}
          </section>
        ) : item.quantity > 0 && (
          <section className={`card row${bookDue < today && item.received_on >= startedOn ? " alert-card" : ""}`} style={{ justifyContent: "space-between" }}>
            <span>{item.received_on < startedOn
              ? "Not in the bound book yet. It was in stock before your electronic book started: bring it forward."
              : `Not in the bound book yet. ${bookDue < today ? "Was due" : "Due"} ${formatDay(bookDue)}.`}</span>
            <Link className="btn" href={`/dashboard/book/new?store=${s}&item=${item.id}`}>Log in bound book</Link>
          </section>
        ))}

        <div className="two" style={{ alignItems: "start", marginTop: 16 }}>
          <section className="card stack">
            <h2>Change stock</h2>
            <form className="stack" action={adjustStock.bind(null, s, item.id)}>
              <div className="two">
                <div><label htmlFor="reason">Reason</label>
                  <select id="reason" name="reason" defaultValue="received">
                    {ADJUST_REASONS.filter((r) => !(firearm && r.reason === "returned")).map((r) => <option key={r.reason} value={r.reason}>{MOVE_REASON_LABEL[r.reason]}</option>)}
                  </select></div>
                <div><label htmlFor="amount">How many</label><input id="amount" name="amount" type="number" required defaultValue={1} min={-99999} max={99999} /></div>
              </div>
              <div className="two">
                <div><label htmlFor="unit_cost">Unit cost, if received ($)</label><input id="unit_cost" name="unit_cost" inputMode="decimal" /></div>
                <div><label htmlFor="note">Note</label><input id="note" name="note" maxLength={500} placeholder="Invoice, customer, reason" /></div>
              </div>
              <div><button type="submit">Save change</button></div>
            </form>
            <form className="stack" action={setCount.bind(null, s, item.id)} style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
              <input type="hidden" name="expected" value={item.quantity} />
              <div className="two">
                <div><label htmlFor="counted">Shelf count</label><input id="counted" name="counted" type="number" min={0} max={99999} required /></div>
                <div><label htmlFor="count-note">Note</label><input id="count-note" name="note" maxLength={500} placeholder="Monthly count" /></div>
              </div>
              <div><button className="alt" type="submit">Save count</button></div>
            </form>
            {firearm && <NotBoundBook bookOn={bookOn} />}
          </section>

          <section className="card">
            <h2>History</h2>
            {moves.length === 0 ? <p className="muted">No stock changes yet.</p> : (
              <div className="scroll">
                <table>
                  <thead><tr><th>When</th><th>Change</th><th>After</th><th>Who</th></tr></thead>
                  <tbody>
                    {moves.map((m) => (
                      <tr key={m.id} className={m.reason === "lost_stolen" ? "alert" : undefined}>
                        <td style={{ whiteSpace: "nowrap" }}>{when(m.at)}</td>
                        <td>{MOVE_REASON_LABEL[m.reason]} {m.delta > 0 ? "+" : ""}{m.delta}
                          {m.ticket_id && <> · <Link href={`/dashboard/tickets/${m.ticket_id}?store=${s}`}>ticket #{ticketNo.get(m.ticket_id) ?? ""}</Link></>}
                          {m.note && <div className="muted">{m.note}</div>}</td>
                        <td>{m.quantity_after}</td>
                        <td className="muted">{m.actor ? who.get(m.actor) ?? "Former staff" : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <section className="card">
          <h2>Details</h2>
          <form className="stack" action={updateItem.bind(null, s, item.id)}>
            <ItemFields item={item} today={today} />
            <div className="row">
              <button type="submit">Save details</button>
            </div>
          </form>
          <form action={setArchived.bind(null, s, item.id, !item.archived)} style={{ marginTop: 12 }}>
            <button className="alt" type="submit">{item.archived ? "Restore to the main list" : "Archive this item"}</button>
          </form>
        </section>
      </main>
    </>
  );
}
