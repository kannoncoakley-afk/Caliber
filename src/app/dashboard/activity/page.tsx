import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { ACTIVITY_FILTERS, describeActivity, type ActivityCategory } from "@/lib/activity";
import type { AuditRow } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Activity" };
export const dynamic = "force-dynamic";

const PAGE = 100;

export default async function Activity({ searchParams }: { searchParams: Promise<{ store?: string; f?: string; page?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  const f = sp.f && sp.f in ACTIVITY_FILTERS ? (sp.f as ActivityCategory) : null;
  const page = Math.max(0, Math.min(1000, Number.parseInt(sp.page ?? "0", 10) || 0));

  if (!canManage(role)) {
    return (
      <>
        <StaffHeader ctx={ctx} current="desk" />
        <main className="narrow"><h1>Activity</h1><p>Only owners and managers can see the activity log.</p></main>
      </>
    );
  }

  let q = db.from("audit_log").select("id, transfer_id, actor, action, detail, at").eq("store_id", s);
  if (f) q = q.or(ACTIVITY_FILTERS[f].prefixes.map((p) => `action.like.${p}*`).join(","));
  const { data, error } = await q.order("at", { ascending: false }).order("id", { ascending: false }).range(page * PAGE, page * PAGE + PAGE);
  if (error) throw new ReadError();
  const rows = (data ?? []) as AuditRow[];
  const more = rows.length > PAGE;
  const shown = rows.slice(0, PAGE);

  const ids = [...new Set(shown.map((r) => r.transfer_id).filter(Boolean))] as string[];
  const { data: numbers } = ids.length ? await db.from("transfers").select("id, number").in("id", ids) : { data: [] };
  const numberOf = new Map((numbers ?? []).map((t: { id: string; number: number }) => [t.id, t.number]));
  const { data: team } = await db.rpc("store_team", { p_store: s });
  const who = new Map(((team ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));
  const actor = (id: string | null) => (id ? who.get(id) ?? "Former staff member" : "Customer or system");
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const link = (o: { f?: string | null; page?: number }) => {
    const p = new URLSearchParams({ store: s });
    if (o.f) p.set("f", o.f);
    if (o.page) p.set("page", String(o.page));
    return `/dashboard/activity?${p}`;
  };

  return (
    <>
      <StaffHeader ctx={ctx} current="activity" />
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div><h1>Activity</h1><p className="muted">Every change at {store.name}: who, what and when. Entries can&apos;t be edited or deleted.</p></div>
          <Link className="btn alt" href={`/dashboard/activity/export?store=${s}`}>Export CSV</Link>
        </div>
        <nav className="row" aria-label="Filter" style={{ margin: "16px 0" }}>
          <Link className={!f ? "btn" : "btn alt"} aria-current={!f ? "true" : undefined} href={link({})}>All</Link>
          {(Object.keys(ACTIVITY_FILTERS) as ActivityCategory[]).map((k) => (
            <Link key={k} className={k === f ? "btn" : "btn alt"} aria-current={k === f ? "true" : undefined} href={link({ f: k })}>{ACTIVITY_FILTERS[k].label}</Link>
          ))}
        </nav>
        {shown.length === 0 ? <p className="muted">Nothing here yet.</p> : (
          <div className="card scroll" style={{ padding: 0 }}>
            <table className="log">
              <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const line = describeActivity(r, r.transfer_id ? numberOf.get(r.transfer_id) : undefined);
                  return (
                    <tr key={r.id} className={line.alert ? "alert" : undefined}>
                      <td style={{ whiteSpace: "nowrap" }}>{when(r.at)}</td>
                      <td>{actor(r.actor)}</td>
                      <td>{line.text}{r.transfer_id && numberOf.has(r.transfer_id) && (
                        <> <Link href={`/dashboard?store=${s}&t=${r.transfer_id}`} aria-label={`Open transfer #${numberOf.get(r.transfer_id)}`}>Open</Link></>
                      )}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          {page > 0 && <Link className="btn alt" href={link({ f, page: page - 1 })}>Newer</Link>}
          {more && <Link className="btn alt" href={link({ f, page: page + 1 })}>Older</Link>}
        </div>
      </main>
    </>
  );
}
