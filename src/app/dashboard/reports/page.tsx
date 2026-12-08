import Link from "next/link";
import type { Metadata } from "next";
import { canManage, staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { formatMoney, formatMoneyShort } from "@/lib/money";
import { allRows } from "@/lib/supabase/paged";
import {
  RANGES, WEEKDAYS, WEEKDAY_NAMES, change, countSeries, moveStats, parseRange, period, pickupWeekdays, soldSeries, stockNow,
  ticketCategories, ticketStats, ticketsNow, topSellers, transferStats, transfersNow,
  type RangeKey, type ReportItem, type ReportMove, type ReportTicket, type ReportTransfer,
} from "@/lib/reports";
import { hasUpdate4 } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { BarList, ColumnChart, Stat, type ColumnPoint } from "@/components/Charts";

export const metadata: Metadata = { title: "Reports" };
export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-US");
function daysText(d: number | null): string {
  if (d == null) return "—";
  if (d < 1) return "<1 day";
  const r = Math.round(d * 10) / 10;
  return `${r.toLocaleString("en-US")} ${r === 1 ? "day" : "days"}`;
}

export default async function Reports({ searchParams }: { searchParams: Promise<{ store?: string; days?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role } = ctx;
  const s = store.id;
  if (!canManage(role)) {
    return (
      <>
        <StaffHeader ctx={ctx} current="reports" />
        <main><h1>Reports</h1><p className="panel">Reports show sales, costs and stock value, so only owners and managers can see them.</p></main>
      </>
    );
  }

  const range = parseRange(sp.days);
  const tz = store.timezone;
  const today = localDate(tz);
  const p = period(range, today);
  const vs = RANGES[range].previous;
  const v4 = hasUpdate4(store);
  // Two days of slack before the earlier window covers any time zone; rows are sorted into days below.
  const since = new Date(Date.parse(`${p.previous.start}T00:00:00Z`) - 2 * 86_400_000).toISOString();

  const [transfers, tickets, items, moves] = await Promise.all([
    allRows<ReportTransfer>((a, b) => db.from("transfers")
      .select("status, firearm_type, booked_at, arrived_at, completed_at, fee_cents, fee_paid").eq("store_id", s)
      .or(`booked_at.gte.${since},completed_at.gte.${since},status.in.(expected,arrived,scheduled)`)
      .order("booked_at").order("id").range(a, b)),
    v4 ? allRows<ReportTicket>((a, b) => db.from("work_tickets")
      .select("status, category, promised_on, final_cents, paid, received_at, ready_at, closed_at").eq("store_id", s)
      .or(`received_at.gte.${since},ready_at.gte.${since},closed_at.gte.${since},status.in.(open,in_progress,waiting_parts,ready)`)
      .order("received_at").order("id").range(a, b)) : Promise.resolve([] as ReportTicket[]),
    v4 ? allRows<ReportItem>((a, b) => db.from("inventory_items")
      .select("id, name, kind, quantity, cost_cents, price_cents, reorder_point, received_on, archived").eq("store_id", s)
      .order("id").range(a, b)) : Promise.resolve([] as ReportItem[]),
    v4 ? allRows<ReportMove>((a, b) => db.from("inventory_moves")
      .select("item_id, delta, reason, unit_cost_cents, at").eq("store_id", s).gte("at", since).neq("reason", "opening")
      .order("id").range(a, b), 50) : Promise.resolve([] as ReportMove[]),
  ]);

  const points = (values: number[]): ColumnPoint[] =>
    p.buckets.map((b, i) => ({ key: b.key, axis: b.axis, tip: b.tip, value: values[i], partial: b.partial }));
  const per = `per ${RANGES[range].unit}`;
  const head = { day: "Day", week: "Week", month: "Month" }[RANGES[range].unit];

  const T = transferStats(transfers, p, tz);
  const T0 = transferStats(transfers, p.previous, tz);
  const Tn = transfersNow(transfers);
  const weekdays = pickupWeekdays(transfers, p, tz);

  const K = ticketStats(tickets, p, tz);
  const K0 = ticketStats(tickets, p.previous, tz);
  const Kn = ticketsNow(tickets, today);

  const byId = new Map(items.map((i) => [i.id, i]));
  const S = stockNow(items, today);
  const M = moveStats(moves, byId, p, tz);
  const M0 = moveStats(moves, byId, p.previous, tz);
  const top = topSellers(moves, byId, p, tz);

  const rangeLink = (k: RangeKey) => `/dashboard/reports?store=${s}${k === "30" ? "" : `&days=${k}`}`;

  return (
    <>
      <StaffHeader ctx={ctx} current="reports" />
      <main>
        <h1>Reports</h1>
        <p className="muted">{store.name} · {formatDay(p.start)} to {formatDay(p.end)} · changes compare with {vs}.</p>
        <nav className="row" aria-label="Time range">
          {(Object.keys(RANGES) as RangeKey[]).map((k) => (
            <Link key={k} className={k === range ? "btn" : "btn alt"} aria-current={k === range ? "true" : undefined} href={rangeLink(k)}>{RANGES[k].label}</Link>
          ))}
        </nav>

        <section className="report" aria-labelledby="r-transfers">
          <h2 id="r-transfers">Transfers</h2>
          <div className="stats">
            <Stat label="Booked" value={n(T.booked)} delta={{ ...change(T.booked, T0.booked), good: "up", vs }}
              note={T.booked ? `${Math.round((T.handguns / T.booked) * 100)}% handguns${T.cancelled ? ` · ${T.cancelled} cancelled` : ""}` : undefined} />
            <Stat label="Picked up" value={n(T.pickedUp)} delta={{ ...change(T.pickedUp, T0.pickedUp), good: "up", vs }} />
            <Stat label="Transfer fees collected" value={formatMoneyShort(T.feesCents)} delta={{ ...change(T.feesCents, T0.feesCents), good: "up", vs }} />
            <Stat label="Typical time on the shelf" value={daysText(T.medianShelfDays)} note="Median, arrival to pickup" />
            <Stat label="On the shelf now" value={n(Tn.onShelf)} note={`${n(Tn.inbound)} more on the way`} />
          </div>
          <div className="report-grid">
            <div className="card"><ColumnChart title="Transfers booked" sub={per} head={head} unit={["transfer", "transfers"]} points={points(countSeries(p, transfers.map((t) => t.booked_at), tz))} /></div>
            <div className="card">
              <ColumnChart title="Pickups by day of the week" sub="for staffing the counter" head="Day of the week" unit={["pickup", "pickups"]}
                points={WEEKDAYS.map((d, i) => ({ key: d, axis: d, tip: WEEKDAY_NAMES[i], value: weekdays[i] }))} />
            </div>
          </div>
        </section>

        <section className="report" aria-labelledby="r-tickets">
          <h2 id="r-tickets">Service tickets</h2>
          {!v4 ? <Update4Notice what="Service ticket reports" /> : (
            <>
              <div className="stats">
                <Stat label="Opened" value={n(K.opened)} delta={{ ...change(K.opened, K0.opened), good: "up", vs }} />
                <Stat label="Picked up" value={n(K.pickedUp)} delta={{ ...change(K.pickedUp, K0.pickedUp), good: "up", vs }} />
                <Stat label="Service revenue" value={formatMoneyShort(K.revenueCents)} delta={{ ...change(K.revenueCents, K0.revenueCents), good: "up", vs }}
                  note={K.unpaid ? `${K.unpaid} picked up unpaid: ${formatMoney(K.unpaidCents)}` : "Final amounts on picked-up tickets"} tone={K.unpaid ? "alert" : undefined} />
                <Stat label="Typical turnaround" value={daysText(K.medianTurnaroundDays)} note="Median, drop-off to ready" />
                <Stat label="Ready by the promised date" value={K.promised ? `${Math.round((K.onTime / K.promised) * 100)}%` : "—"}
                  note={K.promised ? `${K.onTime} of ${K.promised} with a promised date` : "No promised dates yet"} />
                <Stat label="In the shop now" value={n(Kn.inShop)} tone={Kn.overdue ? "alert" : undefined}
                  note={`${Kn.overdue ? `${Kn.overdue} overdue · ` : ""}${Kn.waitingParts} waiting on parts · ${Kn.ready} ready`} />
              </div>
              <div className="report-grid">
                <div className="card"><ColumnChart title="Tickets opened" sub={per} head={head} unit={["ticket", "tickets"]} points={points(countSeries(p, tickets.map((t) => t.received_at), tz))} /></div>
                <div className="card">
                  <BarList title="Tickets by kind of work" sub="opened in this period"
                    rows={ticketCategories(tickets, p, tz).map((c) => ({ key: c.key, label: c.label, value: c.value, display: n(c.value) }))} />
                </div>
              </div>
            </>
          )}
        </section>

        <section className="report" aria-labelledby="r-stock">
          <h2 id="r-stock">Inventory</h2>
          {!v4 ? <Update4Notice what="Inventory reports" /> : (
            <>
              <div className="stats">
                <Stat label="Stock at cost" value={formatMoneyShort(S.cost)} note={S.noCost ? `${n(S.noCost)} items have no cost` : `${n(S.units)} units on hand`} />
                <Stat label="Stock at retail" value={formatMoneyShort(S.retail)}
                  note={S.retail > S.cost && !S.noCost && !S.noPrice ? `${formatMoney(S.retail - S.cost)} margin at list prices` : S.noPrice ? `${n(S.noPrice)} items have no price` : undefined} />
                <Stat label="Units sold" value={n(M.sold)} delta={{ ...change(M.sold, M0.sold), good: "up", vs }}
                  note={M.sold ? `About ${formatMoney(M.salesCents)} at today's prices` : undefined} />
                <Stat label="Low or out" value={n(S.low + S.out)} tone={S.low + S.out ? "alert" : undefined} note="Items at or under their reorder point" />
                <Stat label="Aged stock" value={formatMoneyShort(S.agedCostCents)} note={`${n(S.aged)} items on hand 180+ days`} />
                <Stat label="Lost, stolen or damaged" value={n(M.shrink)} tone={M.lostStolen ? "alert" : undefined}
                  note={M.shrink ? `${formatMoney(M.shrinkCents)} at cost${M.lostStolen ? ` · ${M.lostStolen} lost or stolen` : ""}` : "Units in this period"} />
              </div>
              {M.lostStolen > 0 && (
                <p className="panel" role="note">Items were marked lost or stolen in this period. A lost or stolen firearm must be reported to ATF within 48 hours (1-888-930-9275, Form 3310.11) and to local police.</p>
              )}
              <div className="report-grid">
                <div className="card"><ColumnChart title="Units sold" sub={per} head={head} unit={["unit", "units"]} points={points(soldSeries(p, moves, tz))} /></div>
                <div className="card">
                  <BarList title="Top sellers" sub="units sold in this period" empty="No sales recorded in this period. Record sales on each item's page."
                    rows={top.map((r) => ({ ...r, display: n(r.value) }))} />
                </div>
                <div className="card">
                  <BarList title="Stock value by kind" sub="at cost" empty="Add costs to items to see where your money sits."
                    rows={S.byKind.map((k) => ({ key: k.key, label: k.label, value: k.value, display: formatMoney(k.value), note: `${n(k.items)} items` }))} />
                </div>
                <div className="card stack">
                  <b>What to do with this</b>
                  <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>
                    <li>Aged stock is cash sitting on the shelf: mark it down, bundle it, or send it back.</li>
                    <li>Reorder top sellers before they run out: set a reorder point on each item.</li>
                    <li>Units sold counts sales staff record in Caliber. Caliber is not a register, so match it against your point of sale.</li>
                  </ul>
                  <p className="row" style={{ margin: 0 }}>
                    <Link className="btn alt" href={`/dashboard/inventory?store=${s}&f=aged`}>See aged stock</Link>
                    <Link className="btn alt" href={`/dashboard/inventory?store=${s}&f=low`}>See low stock</Link>
                  </p>
                </div>
              </div>
            </>
          )}
        </section>
      </main>
    </>
  );
}
