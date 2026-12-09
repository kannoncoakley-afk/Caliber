import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { formatDay, isDateString, localDate } from "@/lib/dates";
import { FIELD_LABEL, asFirstEntered, disposedToDetail, receivedFrom, safeSearch, type CorrectableField } from "@/lib/book";
import { allBookLines, teamEmails } from "@/lib/book-data";
import { allRows } from "@/lib/supabase/paged";
import { hasUpdate6, type BookCorrection } from "@/lib/types";
import { PrintButton } from "@/components/PrintButton";

export const metadata: Metadata = { title: "Bound book printout" };
export const dynamic = "force-dynamic";

/**
 * The book in ATF's layout (27 CFR 478.125(e)): description of the firearm, receipt and
 * disposition, one line each. Also prints the corrections report.
 */
export default async function PrintBook({ searchParams }: {
  searchParams: Promise<{ store?: string; status?: string; q?: string; from?: string; to?: string; view?: string }>;
}) {
  const sp = await searchParams;
  const { db, store } = await staffContext(sp.store);
  if (!hasUpdate6(store)) notFound();
  const s = store.id;
  const from = isDateString(sp.from) ? sp.from : null;
  const to = isDateString(sp.to) ? sp.to : null;
  const view = sp.view === "first" ? "first" : sp.view === "corrections" ? "corrections" : "current";
  const q = safeSearch(sp.q ?? "").toUpperCase();
  const printed = new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, dateStyle: "long", timeStyle: "short" }).format(new Date());
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  const [all, corrections] = await Promise.all([
    allBookLines(db, s),
    allRows<BookCorrection>((a, b) => db.from("book_corrections").select("*").eq("store_id", s).order("id").range(a, b), 100),
  ]);
  const lineById = new Map(all.map((l) => [l.id, l]));
  const shown = (view === "first" ? all.map((l) => asFirstEntered(l, corrections)) : all).filter((l) =>
    (sp.status !== "onhand" || !l.disposed_on) && (sp.status !== "disposed" || !!l.disposed_on)
    && (!from || l.acquired_on >= from || (!!l.disposed_on && l.disposed_on >= from))
    && (!to || l.acquired_on <= to)
    && (!q || [l.serial, l.manufacturer, l.importer, l.model, l.acquired_from_name, l.disposed_to_name, l.disposed_4473, String(l.number)]
      .some((v) => (v ?? "").toUpperCase().includes(q))));
  const who = view === "corrections" ? await teamEmails(db, s) : new Map<string, string>();

  const scope = [
    sp.status === "onhand" ? "firearms on hand" : sp.status === "disposed" ? "disposed lines" : "all lines",
    from || to ? `${from ? `from ${formatDay(from)}` : ""}${to ? ` to ${formatDay(to)}` : ""}` : "",
    q ? `matching "${safeSearch(sp.q ?? "")}"` : "",
    view === "first" ? "as first written, before corrections" : view === "current" ? "as corrected" : "",
  ].filter(Boolean).join(", ");

  return (
    <main className="book-print">
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <PrintButton label="Print" />
        <Link className="btn alt" href={`/dashboard/book?store=${s}`}>Back to the book</Link>
        <form className="row" style={{ marginLeft: "auto" }}>
          <input type="hidden" name="store" value={s} />
          <input type="hidden" name="view" value={view} />
          <label className="row" style={{ margin: 0, fontWeight: 500 }}>From <input type="date" name="from" defaultValue={from ?? ""} style={{ width: "auto" }} /></label>
          <label className="row" style={{ margin: 0, fontWeight: 500 }}>To <input type="date" name="to" defaultValue={to ?? ""} style={{ width: "auto" }} /></label>
          {view !== "corrections" && (
            <select name="status" defaultValue={sp.status ?? "all"} style={{ width: "auto" }} aria-label="Which lines">
              <option value="all">All lines</option><option value="onhand">On hand</option><option value="disposed">Disposed</option>
            </select>
          )}
          <button type="submit" className="alt">Show</button>
        </form>
      </div>

      <header className="book-head">
        <div>
          <h1>{view === "corrections" ? "Corrections to the Firearms Acquisition and Disposition Record" : "Firearms Acquisition and Disposition Record"}</h1>
          <p>{store.name}{store.license_number ? ` · License ${store.license_number}` : ""}{store.is_demo ? " · DEMO STORE: SAMPLE DATA, NOT A REAL RECORD" : ""}</p>
        </div>
        <p className="muted">Printed {printed}{scope ? ` · ${scope}` : ""}</p>
      </header>

      {view === "corrections" ? (
        corrections.length === 0 ? <p>No corrections have been made.</p> : (
          <table className="atf">
            <thead><tr><th>Line</th><th>Corrected</th><th>By</th><th>Reason</th><th>Field</th><th>Was</th><th>Now</th></tr></thead>
            <tbody>
              {corrections.filter((c) => (!from || localDate(store.timezone, new Date(c.at)) >= from) && (!to || localDate(store.timezone, new Date(c.at)) <= to)).flatMap((c) =>
                Object.keys(c.after).filter((f) => f !== "disposed_entered_by").map((f, n) => (
                  <tr key={`${c.id}-${f}`}>
                    <td>{n === 0 ? lineById.get(c.entry_id)?.number : ""}</td>
                    <td>{n === 0 ? when(c.at) : ""}</td>
                    <td>{n === 0 ? (c.actor ? who.get(c.actor) ?? "Former staff member" : "") : ""}</td>
                    <td>{n === 0 ? c.reason : ""}</td>
                    <td>{FIELD_LABEL[f as CorrectableField] ?? f}</td>
                    <td>{f === "disposed_entered_at" && c.before[f] ? when(String(c.before[f])) : String(c.before[f] ?? "")}</td>
                    <td>{f === "disposed_entered_at" ? "(disposition removed)" : String(c.after[f] ?? "")}</td>
                  </tr>
                )))}
            </tbody>
          </table>
        )
      ) : (
        <table className="atf">
          <thead>
            <tr>
              <th rowSpan={2}>Line</th>
              <th colSpan={5}>Description of firearm</th>
              <th colSpan={2}>Receipt</th>
              <th colSpan={3}>Disposition</th>
            </tr>
            <tr>
              <th>Manufacturer and/or importer</th><th>Model</th><th>Serial no.</th><th>Type</th><th>Caliber or gauge</th>
              <th>Date</th><th>Name and address or license no.</th>
              <th>Date</th><th>Name</th><th>Address or license no. if licensee, or Form 4473 serial no. if filed numerically</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id}>
                <td>{l.number}</td>
                <td>{l.manufacturer}{l.importer ? ` / ${l.importer}` : ""}</td>
                <td>{l.model}</td>
                <td className="serial">{l.serial}</td>
                <td>{l.type}</td>
                <td>{l.caliber}</td>
                <td>{l.acquired_on}</td>
                <td className="pre">{receivedFrom(l).join("\n")}{l.brought_forward ? `\n(Brought forward: ${l.brought_forward})` : ""}</td>
                <td>{l.disposed_on ?? ""}</td>
                <td>{l.disposed_to_name ?? ""}</td>
                <td className="pre">{disposedToDetail(l).join("\n")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ marginTop: 12 }}>
        {view === "corrections" ? `${corrections.length} correction${corrections.length === 1 ? "" : "s"}.` : `${shown.length} line${shown.length === 1 ? "" : "s"}.`}
        {" "}Kept electronically in Caliber. Lines are never deleted; each correction keeps the values it replaced, who made it, when and why.
      </p>
    </main>
  );
}
