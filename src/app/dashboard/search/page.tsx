import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { canManage, staffContext } from "@/lib/staff";
import { StaffHeader } from "@/components/StaffHeader";
import {
  SECTIONS, SECTION_LABEL, matchShortcuts, parseQuery, recordHref, searchHref, singleExactHit,
  type Query, type Section, type SectionResult,
} from "@/lib/search";
import { searchAll, searchSection, type Hits, type ItemHit, type LineHit, type TicketHit, type TransferHit } from "@/lib/search-data";
import { STATUS_LABEL, hasUpdate4, hasUpdate6 } from "@/lib/types";
import { formatUsPhone } from "@/lib/phone";
import { TICKET_STATUS_LABEL } from "@/lib/tickets";
import { ITEM_KIND_LABEL } from "@/lib/inventory";
import { formatMoney } from "@/lib/money";
import { formatDay } from "@/lib/dates";
import { DISPOSED_KIND_SHORT } from "@/lib/book";

export const metadata: Metadata = { title: "Find" };
export const dynamic = "force-dynamic";

/** Results per section at first; the rest are a click away. */
const SHOWN = 8;
/** Fetched per section at first, so exact matches can be put on top. */
const FETCHED = 25;
/** Results per page when one section is shown in full. */
const PAGE = 50;

const NOUN: Record<Section, [string, string]> = {
  transfers: ["transfer", "transfers"],
  tickets: ["service ticket", "service tickets"],
  inventory: ["item", "items"],
  book: ["bound book line", "bound book lines"],
};
const plural = (n: number, section: Section) => `${n.toLocaleString("en-US")} ${NOUN[section][n === 1 ? 0 : 1]}`;

/** Wraps the searched words in <mark> wherever they appear in a piece of text. */
function marker(q: Query) {
  const words = q.words.map((w) => w.text).sort((a, b) => b.length - a.length);
  if (!words.length) return (s: string | null | undefined): ReactNode => s ?? "";
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return (s: string | null | undefined): ReactNode => {
    if (!s) return "";
    return s.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
  };
}

export default async function Search({ searchParams }: {
  searchParams: Promise<{ store?: string; q?: string; in?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  const tz = store.timezone;
  const q = parseQuery(sp.q);
  const available: Section[] = SECTIONS.filter((x) => x === "transfers" || (x === "book" ? hasUpdate6(store) : hasUpdate4(store)));
  const only = available.find((x) => x === sp.in);
  const page = Math.max(1, Math.min(1000, Number.parseInt(sp.page ?? "1", 10) || 1));
  const pages = matchShortcuts(q, { manager: canManage(role), update4: hasUpdate4(store), book: hasUpdate6(store) });

  let hits: Hits | null = null;
  let full: SectionResult<{ id: string }> | null = null;
  if (q && only) {
    full = await searchSection(db, s, only, q, (page - 1) * PAGE, page * PAGE - 1);
    // A page past the end (an old link, or fewer matches now) goes to the last page there is.
    if (page > 1 && (full.error || (full.rows.length === 0 && full.count > 0))) {
      const last = full.error ? 1 : Math.ceil(full.count / PAGE);
      redirect(searchHref(s, q.text, { in: only, page: last }));
    }
  } else if (q) {
    hits = await searchAll(db, s, q, available, FETCHED);
    // A scan that matches exactly one record opens it.
    const hit = singleExactHit(Object.values(hits), q);
    if (hit) redirect(recordHref(hit.section, hit.id, s));
  }

  const mark = q ? marker(q) : (x: string | null | undefined): ReactNode => x ?? "";
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
  const phoneLink = (e164: string) => (
    <Link className="over" href={searchHref(s, e164.replace(/^\+1/, ""))} title="Find everything for this phone number">{formatUsPhone(e164)}</Link>
  );
  const meta = (parts: ReactNode[]) => {
    const kept = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== "");
    return kept.length ? <span className="muted">{kept.map((p, i) => <span key={i}>{i ? " · " : ""}{p}</span>)}</span> : null;
  };

  const transfer = (t: TransferHit) => (
    <li key={t.id}>
      <span className="hit-head">
        <Link className="go" href={recordHref("transfers", t.id, s)}>#{t.number} {mark(t.customer_name)}</Link>
        <span className={`pill ${t.status}`}>{STATUS_LABEL[t.status]}</span>
      </span>
      <span>{mark(t.item_description)}</span>
      {meta([
        phoneLink(t.customer_phone),
        t.customer_email && mark(t.customer_email),
        t.tracking && <>Tracking <span className="serial">{mark(t.tracking)}</span></>,
        t.source && mark(t.source),
        t.status === "done" && t.completed_at ? `Picked up ${day(t.completed_at)}` : `Booked ${day(t.booked_at)}`,
      ])}
    </li>
  );
  const ticket = (t: TicketHit) => (
    <li key={t.id}>
      <span className="hit-head">
        <Link className="go" href={recordHref("tickets", t.id, s)}>#{t.number} {mark(t.customer_name)}</Link>
        <span className={`pill ${t.status === "ready" ? "arrived" : t.status === "picked_up" ? "done" : ""}`}>{TICKET_STATUS_LABEL[t.status]}</span>
      </span>
      <span>{mark(t.item_description)}{t.serial ? <> · serial <span className="serial">{mark(t.serial)}</span></> : null}</span>
      {meta([phoneLink(t.customer_phone), `In since ${day(t.received_at)}`, t.promised_on && `Promised ${formatDay(t.promised_on)}`])}
    </li>
  );
  const item = (i: ItemHit) => (
    <li key={i.id}>
      <span className="hit-head">
        <Link className="go" href={recordHref("inventory", i.id, s)}>{mark(i.name)}</Link>
        {i.archived && <span className="pill">Archived</span>}
      </span>
      <span>{meta([ITEM_KIND_LABEL[i.kind], i.brand && mark(i.brand), i.model && mark(i.model), i.caliber && mark(i.caliber), i.condition === "used" && "Used"])}</span>
      {meta([
        i.serial && <>Serial <span className="serial">{mark(i.serial)}</span></>,
        i.sku && <>SKU {mark(i.sku)}</>,
        i.upc && <>UPC {mark(i.upc)}</>,
        `${i.quantity.toLocaleString("en-US")} on hand`,
        i.price_cents != null && formatMoney(i.price_cents),
        i.location && mark(i.location),
      ])}
    </li>
  );
  const line = (l: LineHit) => (
    <li key={l.id}>
      <span className="hit-head">
        <Link className="go" href={recordHref("book", l.id, s)}>Line {l.number}: {mark(l.manufacturer)} {mark(l.model)}</Link>
        {l.disposed_on && l.disposed_kind
          ? <span className="pill">{DISPOSED_KIND_SHORT[l.disposed_kind]}</span>
          : <span className="pill arrived">On hand</span>}
      </span>
      <span>Serial <span className="serial">{mark(l.serial)}</span> · {l.type} · {mark(l.caliber)}</span>
      {meta([
        <>Received {formatDay(l.acquired_on)} from {mark(l.acquired_from_name)}</>,
        l.disposed_on && <>{l.disposed_kind ? DISPOSED_KIND_SHORT[l.disposed_kind] : "Disposed"} {formatDay(l.disposed_on)}{l.disposed_to_name ? <> to {mark(l.disposed_to_name)}</> : null}</>,
      ])}
    </li>
  );
  const rowsOf = (r: SectionResult<{ id: string }>, limit: number) => {
    const rows = r.rows.slice(0, limit);
    switch (r.section) {
      case "transfers": return (rows as TransferHit[]).map(transfer);
      case "tickets": return (rows as TicketHit[]).map(ticket);
      case "inventory": return (rows as ItemHit[]).map(item);
      case "book": return (rows as LineHit[]).map(line);
    }
  };

  const groups = hits ? available.map((x) => hits![x] as SectionResult<{ id: string }>).filter((r) => r.count > 0 || r.error) : [];
  const total = hits ? available.reduce((n, x) => n + hits![x].count, 0) : 0;
  const lastPage = full ? Math.max(1, Math.ceil(full.count / PAGE)) : 1;

  return (
    <>
      <StaffHeader ctx={ctx} current="search" query={q ? (sp.q ?? "").trim().slice(0, 200) : ""} />
      <main>
        {!q ? (
          <>
            <h1>Find anything</h1>
            <p className="muted">Search every transfer, service ticket, inventory item and bound book line at {store.name}, from the box at the top of any page. Press <kbd>/</kbd> to jump to it.</p>
            <ul className="find-tips">
              <li><b>A customer:</b> their name, email, phone number or its last four digits</li>
              <li><b>A firearm or item:</b> serial number, make, model, UPC or SKU. Scan a barcode into the box: one exact match opens it.</li>
              <li><b>A shipment:</b> its tracking number</li>
              <li><b>A record by number:</b> # and the number, like #57, for transfer, ticket or bound book line 57</li>
            </ul>
            <h2>Go to</h2>
            <ul className="results go-list">
              {pages.map((p) => (
                <li key={p.path}><Link className="go" href={`${p.path}?store=${s}`}>{p.label}</Link><span className="muted">{p.hint}</span></li>
              ))}
            </ul>
          </>
        ) : full && only ? (
          <>
            <p className="muted" style={{ margin: "0 0 4px" }}><Link href={searchHref(s, q.text)}>All results for “{q.text}”</Link></p>
            <h1>{SECTION_LABEL[only]} matching “{q.text}”</h1>
            {full.error ? (
              <p className="panel alert" role="alert">Caliber couldn&apos;t search {SECTION_LABEL[only].toLowerCase()} just now. Try again in a moment.</p>
            ) : full.count === 0 ? (
              <p className="panel note">No {NOUN[only][1]} match “{q.text}”.</p>
            ) : (
              <>
                <p className="muted">
                  {plural(full.count, only)}{lastPage > 1 ? `. Showing ${((page - 1) * PAGE + 1).toLocaleString("en-US")} to ${Math.min(page * PAGE, full.count).toLocaleString("en-US")}` : ""}.
                </p>
                <section className="card result-group"><ul className="results">{rowsOf(full, PAGE)}</ul></section>
                {lastPage > 1 && (
                  <nav className="row" aria-label="Pages">
                    {page > 1 && <Link className="btn alt" href={searchHref(s, q.text, { in: only, page: page - 1 })}>Previous</Link>}
                    <span className="muted">Page {Math.min(page, lastPage)} of {lastPage}</span>
                    {page < lastPage && <Link className="btn alt" href={searchHref(s, q.text, { in: only, page: page + 1 })}>Next</Link>}
                  </nav>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <h1>Results for “{q.text}”</h1>
            <p className="muted">{total === 0 && !groups.length ? "" : `${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"} at ${store.name}.`}</p>
            {pages.length > 0 && (
              <section className="card result-group" aria-labelledby="r-pages">
                <h2 id="r-pages">Go to</h2>
                <ul className="results go-list">
                  {pages.slice(0, 6).map((p) => (
                    <li key={p.path}><Link className="go" href={`${p.path}?store=${s}`}>{p.label}</Link><span className="muted">{p.hint}</span></li>
                  ))}
                </ul>
              </section>
            )}
            {groups.map((r) => (
              <section key={r.section} className="card result-group" aria-labelledby={`r-${r.section}`}>
                <h2 id={`r-${r.section}`}>{SECTION_LABEL[r.section]} <span className="count">{r.error ? "" : r.count.toLocaleString("en-US")}</span></h2>
                {r.error ? (
                  <p className="err" role="alert">Caliber couldn&apos;t search {SECTION_LABEL[r.section].toLowerCase()} just now. Try again in a moment.</p>
                ) : (
                  <>
                    <ul className="results">{rowsOf(r, SHOWN)}</ul>
                    {r.count > SHOWN && (
                      <p className="more"><Link href={searchHref(s, q.text, { in: r.section })}>Show all {plural(r.count, r.section)}</Link></p>
                    )}
                  </>
                )}
              </section>
            ))}
            {total === 0 && !groups.length && (
              <div className="panel note">
                <p style={{ marginTop: 0 }}><b>Nothing at {store.name} matches “{q.text}”.</b></p>
                <p style={{ marginBottom: 0 }}>Check the spelling, use fewer words, or search part of a name, serial or phone number. For a record number, type # first, like #57.</p>
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
