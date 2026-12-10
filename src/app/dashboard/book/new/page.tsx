import Link from "next/link";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { parseDescription } from "@/lib/book";
import { hasUpdate6, type BookEntry, type InventoryItem, type Transfer, type WorkTicket } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { DbUpdateNotice } from "@/components/DbUpdateNotice";
import { KeepForm } from "@/components/KeepForm";
import { EntryFields, type EntryDefaults, type Source } from "../BookFields";
import { saveBookEntry } from "../actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Log a firearm" };
export const dynamic = "force-dynamic";

const isId = (v: string | undefined): v is string => !!v && /^[0-9a-f-]{36}$/.test(v);

export default async function NewLine({ searchParams }: {
  searchParams: Promise<{ store?: string; transfer?: string; ticket?: string; item?: string; back?: string; msg?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store } = ctx;
  const s = store.id;
  const today = localDate(store.timezone);
  const day = (iso: string) => localDate(store.timezone, new Date(iso));
  const startedOn = store.book_started_at ? day(store.book_started_at) : today;

  if (!hasUpdate6(store) || !store.book_enabled) {
    return (
      <>
        <StaffHeader ctx={ctx} current="book" />
        <main className="narrow">
          <p><Link href={`/dashboard/book?store=${s}`}>← Bound book</Link></p>
          <h1>Log a firearm</h1>
          {!hasUpdate6(store) ? <DbUpdateNotice what="The bound book" update="0006" file="0006_bound_book.sql" />
            : <p className="panel note">The bound book is off for {store.name}. {ctx.role === "owner" ? <Link href={`/dashboard/settings?store=${s}#book`}>Turn it on in Settings</Link> : "Ask the owner to turn it on in Settings."}</p>}
        </main>
      </>
    );
  }

  const d: EntryDefaults = {
    manufacturer: "", importer: "", model: "", serial: "", type: "", caliber: "", acquired_on: today,
    acquired_from_name: "", acquired_from_address: "", acquired_from_license: "", carried: false, brought_forward: "", note: "",
  };
  let from: React.ReactNode = null;
  let already: Pick<BookEntry, "id" | "number" | "serial">[] = [];
  let back = sp.back === "desk" || sp.back === "book" ? sp.back : "";
  const linked = async (k: "transfer_id" | "ticket_id" | "item_id", id: string) => {
    const { data, error } = await db.from("book_entries").select("id, number, serial").eq("store_id", s).eq(k, id).order("number");
    if (error) throw new ReadError(); // "none yet" would invite writing the same firearm twice
    return (data ?? []) as typeof already;
  };
  const hidden: [string, string][] = [];

  if (isId(sp.transfer)) {
    const { data: t, error } = await db.from("transfers").select("*").eq("id", sp.transfer).eq("store_id", s).maybeSingle<Transfer>();
    if (error) throw new ReadError();
    if (t) {
      Object.assign(d, parseDescription(t.item_description, t.firearm_type));
      d.acquired_from_name = t.source ?? "";
      if (t.arrived_at) d.acquired_on = day(t.arrived_at);
      if (t.arrived_at && d.acquired_on < startedOn) d.carried = true;
      hidden.push(["transfer_id", t.id]);
      already = await linked("transfer_id", t.id);
      from = <>Transfer #{t.number} for {t.customer_name}: <b>{t.item_description}</b>{t.source ? <>, from {t.source}</> : null}</>;
      back ||= "desk";
    }
  } else if (isId(sp.ticket)) {
    const { data: k, error } = await db.from("work_tickets").select("*").eq("id", sp.ticket).eq("store_id", s).maybeSingle<WorkTicket>();
    if (error) throw new ReadError();
    if (k) {
      Object.assign(d, parseDescription(k.item_description));
      d.serial = k.serial ?? "";
      d.acquired_from_name = k.customer_name;
      d.acquired_on = day(k.received_at);
      if (d.acquired_on < startedOn) d.carried = true;
      d.note = `Service ticket #${k.number}`;
      hidden.push(["ticket_id", k.id]);
      already = await linked("ticket_id", k.id);
      from = <>Service ticket #{k.number} for {k.customer_name}: <b>{k.item_description}</b>. Add their address: it isn&apos;t on the ticket.</>;
      back ||= "ticket";
    }
  } else if (isId(sp.item)) {
    const { data: i, error } = await db.from("inventory_items").select("*").eq("id", sp.item).eq("store_id", s).maybeSingle<InventoryItem>();
    if (error) throw new ReadError();
    if (i) {
      const guess = parseDescription(`${i.brand ?? ""} ${i.model ?? ""} ${i.name}`.trim());
      Object.assign(d, guess, {
        manufacturer: i.brand ?? guess.manufacturer, model: i.model ?? guess.model, caliber: i.caliber ?? guess.caliber,
        serial: i.serial ?? "", acquired_on: i.received_on, carried: i.received_on < startedOn,
      });
      hidden.push(["item_id", i.id]);
      already = (await linked("item_id", i.id));
      from = <>Inventory: <b>{i.name}</b>{i.serial ? `, serial ${i.serial}` : ""}</>;
      back ||= "item";
    }
  }
  hidden.push(["back", back]);

  // People and businesses this store has received firearms from, most recent first.
  const { data: past } = await db.from("book_entries")
    .select("acquired_from_name, acquired_from_address, acquired_from_license")
    .eq("store_id", s).order("number", { ascending: false }).limit(500);
  const seen = new Set<string>();
  const sources: Source[] = [];
  for (const p of (past ?? []) as { acquired_from_name: string; acquired_from_address: string | null; acquired_from_license: string | null }[]) {
    const k = p.acquired_from_name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    sources.push({ name: p.acquired_from_name, address: p.acquired_from_address, license: p.acquired_from_license });
  }
  const known = sources.find((x) => x.name.toLowerCase() === d.acquired_from_name.toLowerCase());
  if (known) {
    d.acquired_from_name = known.name;
    d.acquired_from_address = known.address ?? "";
    d.acquired_from_license = known.license ?? "";
  }

  return (
    <>
      <StaffHeader ctx={ctx} current="book" />
      <main className="narrow" style={{ maxWidth: 760 }}>
        <p><Link href={`/dashboard/book?store=${s}`}>← Bound book</Link></p>
        <h1>Log a firearm received</h1>
        <p className="muted">Due in the book by the close of the next business day after it arrives. Check every detail against the firearm itself.</p>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {from && <p className="panel note">{from}</p>}
        {already.length > 0 && (
          <p className="panel alert" role="note">
            Already in the book as {already.map((a, n) => <span key={a.id}>{n > 0 ? ", " : ""}<Link href={`/dashboard/book/${a.id}?store=${s}`}>line {a.number}</Link> (serial {a.serial})</span>)}.
            {" "}Log another only if there was more than one firearm.
          </p>
        )}
        <KeepForm action={saveBookEntry.bind(null, s)} className="stack card" submit="Save to the bound book" busy="Saving…">
          {hidden.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <EntryFields d={d} today={today} sources={sources} startedOn={store.book_started_at ? startedOn : undefined} />
        </KeepForm>
      </main>
    </>
  );
}
