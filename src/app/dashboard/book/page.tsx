import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { DISPOSED_KIND_SHORT, asFirstEntered, lateFlags, openWeekdays, searchFilter } from "@/lib/book";
import { loadBookTodos, loadMultipleSales, teamEmails } from "@/lib/book-data";
import { hasUpdate6, type AuditRow, type BookCorrection, type BookEntry } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { DbUpdateNotice } from "@/components/DbUpdateNotice";
import { ReadError, readFailed } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Bound book" };
export const dynamic = "force-dynamic";

const PAGE = 100;
const STATUS = { all: "All lines", onhand: "On hand", disposed: "Disposed" } as const;
type Status = keyof typeof STATUS;

export default async function Book({ searchParams }: {
  searchParams: Promise<{ store?: string; q?: string; status?: string; page?: string; view?: string; todo?: string; msg?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  if (!hasUpdate6(store)) {
    return (<><StaffHeader ctx={ctx} current="book" /><main className="narrow"><h1>Bound book</h1>
      <DbUpdateNotice what="The bound book" update="0006" file="0006_bound_book.sql" /></main></>);
  }
  const status: Status = sp.status && sp.status in STATUS ? (sp.status as Status) : "all";
  const q = (sp.q ?? "").trim();
  const page = Math.max(0, Math.min(10_000, Number.parseInt(sp.page ?? "0", 10) || 0));
  const firstView = sp.view === "first";
  const today = localDate(store.timezone);
  const open = openWeekdays(store.pickup_hours);

  let query = db.from("book_entries").select("*", { count: "exact" }).eq("store_id", s);
  if (status === "onhand") query = query.is("disposed_on", null);
  if (status === "disposed") query = query.not("disposed_on", "is", null);
  const filter = q ? searchFilter(q) : null;
  if (filter) query = query.or(filter);
  const [{ data, count, error }, onHand, total, todos, multi] = await Promise.all([
    query.order("number", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1),
    db.from("book_entries").select("id", { count: "exact", head: true }).eq("store_id", s).is("disposed_on", null),
    db.from("book_entries").select("id", { count: "exact", head: true }).eq("store_id", s),
    loadBookTodos(db, store),
    loadMultipleSales(db, store),
  ]);
  if (readFailed(error) || onHand.error || total.error) throw new ReadError();
  const lines = (data ?? []) as BookEntry[];
  const ids = lines.map((l) => l.id);
  const { data: cs } = ids.length ? await db.from("book_corrections").select("id, entry_id, before").in("entry_id", ids) : { data: [] };
  const corrections = (cs ?? []) as Pick<BookCorrection, "id" | "entry_id" | "before">[];
  const corrected = new Set(corrections.map((c) => c.entry_id));
  const shown = firstView ? lines.map((l) => asFirstEntered(l, corrections)) : lines;

  // The daily copy: owners and managers download it; the activity log keeps when.
  let lastCopy: Pick<AuditRow, "actor" | "at"> | null = null;
  let who = new Map<string, string>();
  if (canManage(role) && store.book_enabled) {
    const { data: dl } = await db.from("audit_log").select("actor, at").eq("store_id", s).eq("action", "book.downloaded")
      .order("at", { ascending: false }).limit(1);
    lastCopy = ((dl ?? []) as Pick<AuditRow, "actor" | "at">[])[0] ?? null;
    if (lastCopy?.actor) who = await teamEmails(db, s);
  }
  const copiedToday = lastCopy && localDate(store.timezone, new Date(lastCopy.at)) === today;
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  const overdue = todos.filter((t) => t.overdue).length;
  const todoShown = sp.todo === "all" ? todos : todos.slice(0, 8);
  const link = (o: { status?: Status; page?: number; view?: string; todo?: string }) => {
    const p = new URLSearchParams({ store: s });
    if (q) p.set("q", q);
    const st = o.status ?? status;
    if (st !== "all") p.set("status", st);
    if (o.page) p.set("page", String(o.page));
    if (o.view ?? (firstView ? "first" : "")) p.set("view", o.view ?? "first");
    if (o.todo) p.set("todo", o.todo);
    return `/dashboard/book?${p}`;
  };
  const printLink = `/dashboard/book/print?${new URLSearchParams({ store: s, ...(q ? { q } : {}), ...(status !== "all" ? { status } : {}), ...(firstView ? { view: "first" } : {}) })}`;

  return (
    <>
      <StaffHeader ctx={ctx} current="book" />
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div>
            <h1>Bound book</h1>
            <p className="muted">{store.name}&apos;s firearms acquisition and disposition record{store.license_number ? `, license ${store.license_number}` : ""}. Nothing in it is ever deleted; corrections keep the original.</p>
            <div className="row">
              {store.book_enabled && <Link className="btn" href={`/dashboard/book/new?store=${s}&back=book`}>Log a firearm</Link>}
              <Link className="btn alt" href={printLink}>Print for ATF</Link>
              {canManage(role) && <a className="btn alt" href={`/dashboard/book/export?store=${s}`}>Download a copy</a>}
              {store.book_enabled && canManage(role) && <Link className="btn alt" href={`/dashboard/import?store=${s}`}>Bring forward from a file</Link>}
              <Link className="btn alt" href={`/dashboard/book/print?store=${s}&view=corrections`}>Corrections</Link>
            </div>
          </div>
          <form className="row" role="search">
            <input type="hidden" name="store" value={s} />
            {status !== "all" && <input type="hidden" name="status" value={status} />}
            <input name="q" defaultValue={q} placeholder="Serial, name, model or line" aria-label="Search the book" autoComplete="off" style={{ width: 260 }} />
            <button type="submit">Find</button>
          </form>
        </div>
        {sp.msg && <p className="panel" role="status" style={{ marginTop: 16 }}>{sp.msg}</p>}

        {!store.book_enabled && (
          <div className="card stack tight" style={{ marginTop: 16 }}>
            <h2>Caliber isn&apos;t your bound book yet</h2>
            <p>When it is, every firearm you receive gets a line here, filled in from the order, ticket or inventory item. Pickups record the disposition. Caliber shows what still needs logging and what&apos;s late, flags possible multiple handgun sales, and prints the book in ATF&apos;s layout whenever you&apos;re asked.</p>
            <p>{role === "owner" ? <Link href={`/dashboard/settings?store=${s}#book`}>Read what switching means, and turn it on in Settings</Link> : "The store's owner can turn it on in Settings."}</p>
          </div>
        )}

        {store.book_enabled && canManage(role) && (total.count ?? 0) === 0 && (
          <div className="card stack tight" style={{ marginTop: 16 }}>
            <h2>Bring forward what&apos;s on hand</h2>
            <p>Each firearm still on hand in your old book gets a line here, brought forward with its original date received and where it came from. If they&apos;re in a spreadsheet, or your old program can export them, bring them all forward in one go: Caliber checks every row first and adds them to inventory too.</p>
            <div className="row">
              <Link className="btn" href={`/dashboard/import?store=${s}`}>Import a file</Link>
              <Link className="btn alt" href={`/dashboard/book/new?store=${s}&back=book`}>Log them one at a time</Link>
            </div>
          </div>
        )}

        {store.book_enabled && canManage(role) && (
          <p className={copiedToday ? "panel note" : "panel alert"} role="status">
            {copiedToday
              ? <>Today&apos;s copy was downloaded at {when(lastCopy!.at)}{lastCopy!.actor ? ` by ${who.get(lastCopy!.actor) ?? "a former staff member"}` : ""}. </>
              : <>No copy of the book downloaded today{lastCopy ? ` (last: ${when(lastCopy.at)})` : ""}. ATF expects a daily backup of an electronic book: <a href={`/dashboard/book/export?store=${s}`}>download today&apos;s copy</a> and keep it on a store computer or drive. </>}
          </p>
        )}

        {multi.map((g) => (
          <div key={`${g.person}-${g.due}`} className="card alert-card" role="alert">
            <b>Possible multiple handgun sale: {g.person}</b>
            <p style={{ margin: "6px 0" }}>
              {g.lines.length} handguns within five business days: {g.lines.map((l, n) => (
                <span key={l.id}>{n > 0 ? "; " : ""}<Link href={`/dashboard/book/${l.id}?store=${s}`}>line {l.number}</Link> ({l.manufacturer} {l.model}, {formatDay(l.disposed_on!)})</span>
              ))}.
            </p>
            <p className="muted" style={{ margin: 0 }}>If it&apos;s the same person, ATF Form 3310.4 goes to ATF and your local police or sheriff by the close of business on {formatDay(g.due)} (27 CFR 478.126a).</p>
          </div>
        ))}

        {todos.length > 0 && (
          <section className={overdue ? "card alert-card" : "card"} style={{ marginTop: 16 }}>
            <h2>Needs writing in the book ({todos.length}){overdue ? <span className="err"> · {overdue} overdue</span> : null}</h2>
            <table className="log">
              <tbody>
                {todoShown.map((t) => (
                  <tr key={t.key} className={t.overdue ? "alert" : undefined}>
                    <td>{t.due ? `${t.overdue ? "Was due" : "Due"} ${formatDay(t.due)}` : t.action === "log" ? "Bring forward" : "When it leaves"}</td>
                    <td>{t.what}<div className="muted">{t.why}</div></td>
                    <td style={{ textAlign: "right" }}><Link className="btn small" href={t.href}>{t.action === "log" ? "Log it" : "Record it"}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {todos.length > todoShown.length && <p style={{ margin: "10px 0 0" }}><Link href={link({ todo: "all" })}>Show all {todos.length}</Link></p>}
          </section>
        )}

        <div className="stats">
          <div><span className="muted">On hand</span><b>{onHand.count ?? 0}</b></div>
          <div><span className="muted">Lines in the book</span><b>{total.count ?? 0}</b></div>
          <div><span className="muted">Business days</span><b style={{ fontSize: 18 }}>{open.length === 7 ? "Every day" : open.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(" ")}</b>
            <span className="stat-note">From your pickup hours. Deadlines skip closed days.</span></div>
        </div>

        <nav className="row" aria-label="Filter" style={{ margin: "8px 0 12px" }}>
          {(Object.keys(STATUS) as Status[]).map((k) => (
            <Link key={k} className={k === status ? "btn small" : "btn alt small"} aria-current={k === status ? "true" : undefined} href={link({ status: k, page: 0 })}>{STATUS[k]}</Link>
          ))}
          <span style={{ flex: 1 }} />
          <Link className={firstView ? "btn alt small" : "btn small"} href={link({ view: "", page: page })}>As corrected</Link>
          <Link className={firstView ? "btn small" : "btn alt small"} href={link({ view: "first", page: page })}>As first written</Link>
        </nav>
        {q && <p className="muted">{count ?? 0} line{count === 1 ? "" : "s"} matching &ldquo;{q}&rdquo;. <Link href={`/dashboard/book?store=${s}`}>Clear</Link></p>}

        {shown.length === 0 ? (
          <p className="muted">{q ? "No lines match." : store.book_enabled ? "No lines yet. Log the first firearm you receive, or bring forward what's on hand from your old book." : "No lines."}</p>
        ) : (
          <div className="card scroll" style={{ padding: 0 }}>
            <table className="book">
              <thead>
                <tr><th>Line</th><th>Firearm</th><th>Received</th><th>Disposed</th><th aria-label="Notes" /></tr>
              </thead>
              <tbody>
                {shown.map((l) => {
                  const late = lateFlags(l, store.timezone, open);
                  return (
                    <tr key={l.id}>
                      <td><Link href={`/dashboard/book/${l.id}?store=${s}`}><b>{l.number}</b></Link></td>
                      <td>
                        <Link href={`/dashboard/book/${l.id}?store=${s}`}>{l.manufacturer} {l.model}</Link>
                        <div className="muted"><span className="serial">{l.serial}</span> · {l.type} · {l.caliber}</div>
                      </td>
                      <td>{formatDay(l.acquired_on)}<div className="muted">{l.acquired_from_name}</div></td>
                      <td>{l.disposed_on && l.disposed_kind
                        ? <>{formatDay(l.disposed_on)}<div className="muted">{DISPOSED_KIND_SHORT[l.disposed_kind]}: {l.disposed_to_name}</div></>
                        : <span className="pill arrived">On hand</span>}</td>
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          {late.acquisition && <span className="pill late">Logged late</span>}
                          {late.disposition && <span className="pill late">Disposition late</span>}
                          {corrected.has(l.id) && <span className="pill">Corrected</span>}
                          {l.brought_forward && <span className="pill">Brought forward</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          {page > 0 && <Link className="btn alt" href={link({ page: page - 1 })}>Newer lines</Link>}
          {(count ?? 0) > (page + 1) * PAGE && <Link className="btn alt" href={link({ page: page + 1 })}>Older lines</Link>}
        </div>
      </main>
    </>
  );
}
