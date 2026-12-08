import type { ReactNode } from "react";
import { niceTicks } from "@/lib/reports";

/**
 * Small charts drawn with HTML and CSS: no chart library and no browser script, so they
 * render on the server and pass the Content-Security-Policy. Each bar is a focusable hit
 * target with a hover and keyboard tooltip, and every column chart has a table view.
 * Styles are in globals.css under "Charts".
 */

export interface ColumnPoint { key: string; axis: string; tip: string; value: number; partial?: boolean }

const n = (v: number) => v.toLocaleString("en-US");

/** Columns over time or over ordered groups (days of the week). One series, one color. */
export function ColumnChart({ title, sub, unit, points, head = "Period" }: {
  title: string; sub?: string; unit: [singular: string, plural: string]; points: ColumnPoint[]; head?: string;
}) {
  const max = Math.max(0, ...points.map((p) => p.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const peak = max > 0 ? points.findIndex((p) => p.value === max) : -1;
  const count = points.length;
  // Label every k-th column, counted back from the latest so the newest always has one.
  const every = (most: number) => Math.max(1, Math.ceil(count / most));
  const wide = every(8), narrow = every(5);
  const words = (v: number) => `${n(v)} ${v === 1 ? unit[0] : unit[1]}`;
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <figure className="chart">
      <figcaption><b>{title}</b>{sub && <span className="muted"> {sub}</span>}</figcaption>
      {max === 0 ? <p className="muted chart-empty">Nothing in this period yet.</p> : (
        <div className="colchart">
          {/* The tick labels are positioned absolutely, so the column is sized to the longest one. */}
          <div className="y-ticks" aria-hidden="true" style={{ width: `${Math.max(...ticks.map((t) => n(t).length)) + 0.5}ch` }}>
            {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{n(t)}</span>)}
          </div>
          <div className="plot">
            {ticks.slice(1).map((t) => <i key={t} className="grid" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden="true" />)}
            <ol className="cols" aria-label={title}>
              {points.map((p, i) => {
                const h = (p.value / top) * 100;
                const edge = i < count * 0.2 ? "start" : i >= count * 0.8 ? "end" : "mid";
                const back = count - 1 - i;
                return (
                  <li key={p.key} tabIndex={0} aria-label={`${p.tip}${p.partial ? " so far" : ""}: ${words(p.value)}`} className={`col ${edge}`}>
                    {p.value > 0 && <span className="bar" style={{ height: `${h}%` }} />}
                    {i === peak && <span className="peak" style={{ bottom: `${h}%` }} aria-hidden="true">{n(p.value)}</span>}
                    <span className="tip" aria-hidden="true" style={{ bottom: `calc(${h}% + 26px)` }}>
                      <b>{n(p.value)}</b> {p.value === 1 ? unit[0] : unit[1]}<br /><span>{p.tip}{p.partial ? " (so far)" : ""}</span>
                    </span>
                    <span className={`x${back % wide ? "" : " w"}${back % narrow ? "" : " n"}`} aria-hidden="true">{p.axis}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}
      {max > 0 && (
        <details className="table-view">
          <summary>Show as a table</summary>
          <table>
            <thead><tr><th scope="col">{head}</th><th scope="col" className="num">{unit[1][0].toUpperCase() + unit[1].slice(1)}</th></tr></thead>
            <tbody>
              {points.map((p) => <tr key={p.key}><td>{p.tip}{p.partial ? " (so far)" : ""}</td><td className="num">{n(p.value)}</td></tr>)}
              <tr className="total"><td>Total</td><td className="num">{n(total)}</td></tr>
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

export interface BarRow { key: string; label: string; value: number; display: string; note?: string }

/** Ranked horizontal bars, largest first, each with its value at the tip. */
export function BarList({ title, sub, rows, empty = "Nothing in this period yet." }: {
  title: string; sub?: string; rows: BarRow[]; empty?: string;
}) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <figure className="chart">
      <figcaption><b>{title}</b>{sub && <span className="muted"> {sub}</span>}</figcaption>
      {max === 0 ? <p className="muted chart-empty">{empty}</p> : (
        <ol className="hbars">
          {rows.map((r) => (
            <li key={r.key} tabIndex={0} title={r.note ? `${r.label}: ${r.display} (${r.note})` : undefined}>
              <span className="name">{r.label}</span>
              <span className="track">
                <span className="bar" style={{ ["--w" as string]: (r.value / max).toFixed(4) }} />
                <span className="val">{r.display}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </figure>
  );
}

/** A headline number with an optional comparison and note. */
export function Stat({ label, value, delta, note, tone }: {
  label: string; value: string;
  delta?: { dir: "up" | "down" | "flat"; pct: number | null; good: "up" | "down" | "none"; vs: string };
  note?: string; tone?: "alert";
}) {
  let d: ReactNode = null;
  if (delta) {
    const kind = delta.dir === "flat" || delta.good === "none" ? "flat" : delta.dir === delta.good ? "good" : "bad";
    const arrow = delta.dir === "up" ? "▲" : delta.dir === "down" ? "▼" : "■";
    const text = delta.dir === "flat" ? "Same as" : delta.pct == null ? (delta.dir === "up" ? "Up from none in" : "Down vs") : `${delta.dir === "up" ? "+" : "−"}${Math.abs(delta.pct)}% vs`;
    d = <span className={`delta ${kind}`}><span aria-hidden="true">{arrow}</span> {text} {delta.vs}</span>;
  }
  return (
    <div className={tone === "alert" ? "alert" : undefined}>
      <b>{value}</b>
      <span className="muted">{label}</span>
      {d}
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}
