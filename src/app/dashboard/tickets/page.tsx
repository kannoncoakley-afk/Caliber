import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { formatUsPhone } from "@/lib/phone";
import { OPEN_STATUSES, TICKET_CATEGORY_LABEL, TICKET_STATUS_LABEL, daysWaiting, isOverdue } from "@/lib/tickets";
import { hasUpdate4, type WorkTicket } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Tickets" };
export const dynamic = "force-dynamic";

export default async function Tickets({ searchParams }: { searchParams: Promise<{ store?: string; f?: string; q?: string; msg?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store } = ctx;
  const s = store.id;
  if (!hasUpdate4(store)) {
    return (<><StaffHeader ctx={ctx} current="tickets" /><main><h1>Service tickets</h1><Update4Notice what="Service tickets" /></main></>);
  }
  const today = localDate(store.timezone);
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const { data, error } = await db.from("work_tickets").select("*").eq("store_id", s)
    .or(`status.in.(open,in_progress,waiting_parts,ready),updated_at.gte.${since}`).order("received_at", { ascending: false }).limit(1000);
  if (error) throw new ReadError();
  const all = (data ?? []) as WorkTicket[];
  const { data: team } = await db.rpc("store_team", { p_store: s });
  const who = new Map(((team ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]));

  const FILTERS = {
    open: { label: "In the shop", test: (t: WorkTicket) => OPEN_STATUSES.includes(t.status) },
    ready: { label: "Ready for pickup", test: (t: WorkTicket) => t.status === "ready" },
    overdue: { label: "Overdue", test: (t: WorkTicket) => isOverdue(t, today) },
    done: { label: "Picked up", test: (t: WorkTicket) => t.status === "picked_up" },
    cancelled: { label: "Cancelled", test: (t: WorkTicket) => t.status === "cancelled" },
  } as const;
  type Key = keyof typeof FILTERS;
  const f: Key = sp.f && sp.f in FILTERS ? (sp.f as Key) : "open";
  const q = (sp.q ?? "").toLowerCase().trim();
  const rows = all.filter(FILTERS[f].test).filter((t) => !q ||
    [t.number, t.customer_name, t.customer_phone, t.item_description, t.serial, t.work_requested].join(" ").toLowerCase().includes(q));
  const count = (k: Key) => all.filter(FILTERS[k].test).length;
  const longWait = all.filter((t) => daysWaiting(t) >= 14).length;

  return (
    <>
      <StaffHeader ctx={ctx} current="tickets" />
      <main>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "end" }}>
          <div><h1>Service tickets</h1><p className="muted">Repairs, gunsmithing, cleaning and installs at {store.name}.</p></div>
          <div className="row">
            {canManage(ctx.role) && <Link className="btn alt" href={`/dashboard/tickets/export?store=${s}`}>Export CSV</Link>}
            <Link className="btn" href={`/dashboard/tickets/new?store=${s}`}>New ticket</Link>
          </div>
        </div>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {sp.error && <p className="err" role="alert">{sp.error}</p>}
        <div className="stats">
          <div><b>{count("open")}</b><span className="muted">In the shop</span></div>
          <div><b>{all.filter((t) => t.status === "waiting_parts").length}</b><span className="muted">Waiting on parts</span></div>
          <div><b>{count("ready")}</b><span className="muted">Ready for pickup</span></div>
          <div><b className={count("overdue") ? "err" : ""}>{count("overdue")}</b><span className="muted">Past promised date</span></div>
          <div><b className={longWait ? "err" : ""}>{longWait}</b><span className="muted">Ready 14+ days</span></div>
        </div>
        <nav className="row" aria-label="Filter">
          {(Object.keys(FILTERS) as Key[]).map((k) => (
            <Link key={k} className={k === f ? "btn" : "btn alt"} aria-current={k === f ? "true" : undefined} href={`/dashboard/tickets?store=${s}&f=${k}`}>{FILTERS[k].label} ({count(k)})</Link>
          ))}
          <form className="row" style={{ marginLeft: "auto" }}>
            <input type="hidden" name="store" value={s} /><input type="hidden" name="f" value={f} />
            <input name="q" defaultValue={sp.q} placeholder="Search name, item, serial" aria-label="Search" style={{ width: 240 }} />
          </form>
        </nav>
        <div style={{ marginTop: 16 }}>
          {rows.length === 0 ? <p className="muted">{all.length === 0 ? "No tickets yet. Open one when a customer drops something off." : "Nothing here."}</p> : (
            <div className="card scroll" style={{ padding: 0 }}>
              <table>
                <thead><tr><th>#</th><th>Customer</th><th>Item and work</th><th>Status</th><th>Promised</th><th>Assigned</th></tr></thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td><Link href={`/dashboard/tickets/${t.id}?store=${s}`}><b>{t.number}</b></Link></td>
                      <td>{t.customer_name}<div className="muted">{formatUsPhone(t.customer_phone)}</div></td>
                      <td><Link href={`/dashboard/tickets/${t.id}?store=${s}`}>{t.item_description}</Link>
                        <div className="muted">{TICKET_CATEGORY_LABEL[t.category]} · {t.work_requested.slice(0, 80)}{t.work_requested.length > 80 ? "…" : ""}</div></td>
                      <td><span className={`pill ${isOverdue(t, today) ? "late" : t.status === "ready" ? "arrived" : t.status === "picked_up" ? "done" : ""}`}>
                        {isOverdue(t, today) ? "Overdue" : TICKET_STATUS_LABEL[t.status]}</span>
                        {t.status === "ready" && daysWaiting(t) > 0 && <div className="muted">{daysWaiting(t)} days waiting</div>}</td>
                      <td>{t.promised_on ?? "—"}</td>
                      <td className="muted">{t.assigned_to ? who.get(t.assigned_to) ?? "Former staff" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
