import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { teamEmails } from "@/lib/book-data";
import { hasImports, importResult, importState, importWhat, loadImports } from "@/lib/import-data";
import { hasUpdate6 } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { DbUpdateNotice } from "@/components/DbUpdateNotice";
import { Importer } from "./Importer";

export const metadata: Metadata = { title: "Import" };
export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ store?: string; msg?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  const manager = canManage(role);
  const installed = hasUpdate6(store) && await hasImports(db);
  const imports = manager && installed ? await loadImports(db, s) : [];
  const who = imports.length ? await teamEmails(db, s) : new Map<string, string>();
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  return (
    <>
      <StaffHeader ctx={ctx} current="inventory" />
      <main className="stack">
        <div>
          <h1>Bring in your records</h1>
          <p className="muted">
            Firearms on hand go into your bound book, brought forward from your old record, and into inventory, tied together.
            Other stock goes into inventory. Every row is checked by the same rules as one entered by hand, and nothing already in Caliber is added twice.
          </p>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}

        {!manager ? (
          <p className="panel">Only an owner or manager can import. Ask one to bring in your records.</p>
        ) : !hasUpdate6(store) ? (
          <DbUpdateNotice what="Importing" update="0006" file="0006_bound_book.sql" />
        ) : !installed ? (
          <DbUpdateNotice what="Importing" update="0007" file="0007_import.sql" />
        ) : (
          <Importer storeId={s} today={localDate(store.timezone)} bookEnabled={!!store.book_enabled} isDemo={!!store.is_demo} />
        )}

        {imports.length > 0 && (
          <section className="card stack tight">
            <h2>Past imports</h2>
            <div className="scroll">
              <table>
                <thead><tr><th>Import</th><th>Started</th><th>What</th><th>File</th><th>Result</th><th>By</th></tr></thead>
                <tbody>
                  {imports.map((i) => {
                    const st = importState(i);
                    return (
                      <tr key={i.id}>
                        <td><Link href={`/dashboard/import/${i.id}?store=${s}`}>#{i.number}</Link> <span className={st.className}>{st.label}</span></td>
                        <td>{when(i.started_at)}</td>
                        <td>{importWhat(i)}</td>
                        <td>{i.file_name ?? ""}</td>
                        <td>{importResult(i) || "Nothing added"}</td>
                        <td className="muted">{(i.started_by && who.get(i.started_by)) ?? ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
