import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { teamEmails } from "@/lib/book-data";
import { importResult, importState, importWhat, loadImportReport, oldPlace } from "@/lib/import-data";
import { ITEM_KIND_LABEL } from "@/lib/inventory";
import { hasUpdate6, type ImportRecord } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { PrintButton } from "@/components/PrintButton";
import { SubmitButton } from "@/components/SubmitButton";
import { closeImport, undoImport } from "../actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Import" };
export const dynamic = "force-dynamic";

const n = (x: number) => x.toLocaleString("en-US");
const SHOWN = 500;
/** The close-out list prints in parts of this many lines, so a very large import stays printable. */
const PART = 1000;

export default async function ImportDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ store?: string; msg?: string; part?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  if (!hasUpdate6(store) || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data, error } = await db.from("imports").select("*").eq("id", id).eq("store_id", s).maybeSingle();
  if (error) throw new ReadError();
  const imp = data as ImportRecord | null;
  if (!imp) notFound();
  const manager = canManage(role);
  if (!manager) {
    return (
      <><StaffHeader ctx={ctx} current="import" /><main><h1>Import #{imp.number}</h1><p className="panel">Only an owner or manager can see imports.</p></main></>
    );
  }
  const [{ rows, complete }, who] = await Promise.all([loadImportReport(db, imp.id), teamEmails(db, s)]);
  const person = (uid: string | null) => (uid ? who.get(uid) ?? "Former staff member" : "Unknown");
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const lines = rows.filter((r) => r.entry_id);
  const parts = Math.max(1, Math.ceil(lines.length / PART));
  const part = Math.min(parts, Math.max(1, Math.floor(Number(sp.part)) || 1));
  const partLines = lines.slice((part - 1) * PART, part * PART);
  const span = (list: typeof lines) => `lines ${n(list[0].entry_number ?? 0)} to ${n(list[list.length - 1].entry_number ?? 0)}`;
  // A column only when the import could have put something in it.
  const showBook = imp.to_book || rows.some((r) => r.linked_entry_id);
  const showItems = imp.to_inventory || rows.some((r) => r.linked_item_id);
  const state = importState(imp);
  const canUndo = manager && !imp.undone_at && imp.lines_written === 0 && lines.length === 0 && imp.items_added > 0;
  const oldRecord = imp.source ? `your old record (${imp.source})` : "your old record";
  const report = `/dashboard/import/${imp.id}/report?store=${s}`;

  return (
    <>
      <StaffHeader ctx={ctx} current="import" />
      <main className="stack">
        <p className="no-print"><Link href={`/dashboard/import?store=${s}`}>All imports</Link></p>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h1 style={{ margin: 0 }}>Import #{imp.number}</h1>
          <span className={state.className}>{state.label}</span>
        </div>
        {sp.msg && <p className="panel no-print" role="status">{sp.msg}</p>}

        <section className="card no-print">
          <dl className="facts">
            <dt>What</dt><dd>{importWhat(imp)}</dd>
            {imp.file_name && <><dt>File</dt><dd>{imp.file_name}</dd></>}
            {imp.to_book && imp.source && <><dt>Brought forward from</dt><dd>{imp.source}</dd></>}
            <dt>Started</dt><dd>{when(imp.started_at)} by {person(imp.started_by)}</dd>
            {imp.finished_at && !imp.undone_at && <><dt>Finished</dt><dd>{when(imp.finished_at)}</dd></>}
            {imp.undone_at && <><dt>Undone</dt><dd>{when(imp.undone_at)} by {person(imp.undone_by)}</dd></>}
            <dt>Result</dt><dd>{importResult(imp) || "Nothing added"}</dd>
            {imp.to_book && imp.first_line != null && (
              <><dt>Bound book lines</dt><dd>{imp.first_line === imp.last_line ? `Line ${imp.first_line}` : `Lines ${imp.first_line} to ${imp.last_line}`}</dd></>
            )}
          </dl>
        </section>

        {!complete && (
          <p className="panel alert" role="alert">Caliber couldn&apos;t read every row of this import just now, so the lists below may be missing some. Reload the page before printing or checking anything off.</p>
        )}

        {!imp.finished_at && manager && (
          <section className="card stack tight no-print">
            <h2>This import didn&apos;t finish</h2>
            <p>{n(imp.rows_done)} {imp.rows_done === 1 ? "row was" : "rows were"} saved. If it&apos;s still running in another window, let it finish there. If it stopped (a lost connection or a closed page), close it here, then import the same file again to bring in the rest: rows already here are found and left out.</p>
            <form action={closeImport.bind(null, s, imp.id)}>
              <SubmitButton busy="Closing…" className="alt">Close import #{imp.number}</SubmitButton>
            </form>
          </section>
        )}

        {lines.length > 0 && (
          <section className="card stack tight" id="close-out">
            <h2>Close out the old record</h2>
            <p>
              In {oldRecord}, write each firearm&apos;s disposition as <b>Transferred to electronic record</b>, with the date shown,
              and note its new line number. Keep the old record: it&apos;s still part of your acquisition and disposition records.
            </p>
            <div className="row no-print">
              <PrintButton label={parts > 1 ? `Print part ${part}` : "Print the close-out list"} />
              <a className="btn alt" href={`${report}&view=closeout`}>Download it all (CSV)</a>
            </div>
            {parts > 1 && (
              <>
                <nav className="row no-print" aria-label="Parts of the close-out list">
                  <span className="muted">{n(lines.length)} firearms, in parts of {n(PART)}:</span>
                  {Array.from({ length: parts }, (_, i) => i + 1).map((p) => {
                    const label = `Part ${p} (${span(lines.slice((p - 1) * PART, p * PART))})`;
                    return p === part ? <b key={p} aria-current="page">{label}</b>
                      : <Link key={p} href={`/dashboard/import/${imp.id}?store=${s}&part=${p}#close-out`}>{label}</Link>;
                  })}
                </nav>
                <p><b>Part {part} of {parts}:</b> new {span(partLines)}.</p>
              </>
            )}
            <div className="scroll">
              <table className="atf">
                <thead>
                  <tr><th>Old record</th><th>Firearm</th><th>Serial</th><th>Disposition to write</th><th className="num">New line</th><th>Done</th></tr>
                </thead>
                <tbody>
                  {partLines.map((r) => (
                    <tr key={r.row_number}>
                      <td>{oldPlace(r.brought_forward, imp.source) || `Row ${r.row_number}`}</td>
                      <td>{r.manufacturer} {r.model}{r.importer ? ` (imported by ${r.importer})` : ""}<br /><span className="muted">{r.type}, {r.caliber}</span></td>
                      <td>{r.serial}</td>
                      <td>Transferred to electronic record, {formatDay(localDate(store.timezone, new Date(r.entered_at ?? imp.started_at)))}</td>
                      <td className="num"><Link href={`/dashboard/book/${r.entry_id}?store=${s}`}>{r.entry_number}</Link></td>
                      <td aria-label="Done">☐</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {rows.length > 0 && (
          <section className="card stack tight no-print">
            <h2>What it brought in</h2>
            <div className="row"><a className="btn alt" href={report}>Download the full report (CSV)</a></div>
            <div className="scroll">
              <table>
                <thead><tr><th>Row in file</th>{showBook && <th>Bound book</th>}{showItems && <th>Inventory</th>}</tr></thead>
                <tbody>
                  {rows.slice(0, SHOWN).map((r) => (
                    <tr key={r.row_number}>
                      <td>{r.row_number}</td>
                      {showBook && (
                        <td>
                          {r.entry_id ? <Link href={`/dashboard/book/${r.entry_id}?store=${s}`}>Line {r.entry_number}: {r.manufacturer} {r.model}, serial {r.serial}</Link>
                            : r.linked_entry_id ? <Link href={`/dashboard/book/${r.linked_entry_id}?store=${s}`}>Tied to line {r.linked_entry_number}</Link> : ""}
                        </td>
                      )}
                      {showItems && (
                        <td>
                          {r.item_id ? <><Link href={`/dashboard/inventory/${r.item_id}?store=${s}`}>{r.item_name}</Link> <span className="muted">· {r.item_kind ? ITEM_KIND_LABEL[r.item_kind] : ""}{r.item_kind !== "firearm" ? `, ${n(r.item_quantity ?? 0)} on hand` : ""}{r.item_archived ? ", archived" : ""}</span></>
                            : r.linked_item_id ? <Link href={`/dashboard/inventory/${r.linked_item_id}?store=${s}`}>Tied to {r.linked_item_name}</Link> : ""}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > SHOWN && <p className="muted">And {n(rows.length - SHOWN)} more rows: download the report to see them all.</p>}
          </section>
        )}

        {manager && !imp.undone_at && imp.lines_written > 0 && (
          <section className="card stack tight no-print">
            <h2>Fixing a mistake</h2>
            <p>This import wrote bound book lines, which are permanent, so it can&apos;t be undone. To fix a line, open it and correct it: the values it replaced are kept in its history.</p>
          </section>
        )}
        {canUndo && (
          <section className="card stack tight no-print">
            <h2>Undo this import</h2>
            <p>Archives the {n(imp.items_added)} {imp.items_added === 1 ? "item" : "items"} this import added, so you can fix the file and import it again. Items sold, received, adjusted or put in the bound book since are kept.</p>
            <form action={undoImport.bind(null, s, imp.id)} className="stack tight">
              <label className="check"><input type="checkbox" name="confirm" required /> Archive the items import #{imp.number} added</label>
              <div className="row"><SubmitButton busy="Undoing…" className="alt">Undo import #{imp.number}</SubmitButton></div>
            </form>
          </section>
        )}
      </main>
    </>
  );
}
