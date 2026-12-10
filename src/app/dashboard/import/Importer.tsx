"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { markActive } from "@/components/IdleGuard";
import { ITEM_KIND_LABEL, ITEM_KINDS } from "@/lib/inventory";
import { formatMoney } from "@/lib/money";
import { formatDay } from "@/lib/dates";
import type { ItemKind } from "@/lib/types";
import { readSpreadsheet, MAX_FILE_BYTES, type Workbook } from "@/lib/import/file";
import { requiredGroups, type FieldDef, type FieldKey, type ImportKind } from "@/lib/import/fields";
import { matchColumns } from "@/lib/import/match";
import {
  distinctValues, draftRows, finishPlan, lookupKeys, noChoices, rowList, summarize, valueKey,
  type Existing, type ImportOptions, type RowPlan, type ValueChoices,
} from "@/lib/import/plan";
import { ImportFileError, type Sheet } from "@/lib/import/sheet";
import type { Encoding } from "@/lib/import/text";
import { cellText } from "@/lib/import/values";
import { guardPractice, templateName } from "@/lib/import/templates";
import {
  MAX_ROW_NUMBER, VALUE_FIELD_TITLE, assignField, choose, downloadName, fieldOptions, fixListCsv, keyBatches, mergeExisting,
  missingGroups, reportCsv, restrictMatch, sendBatches, suggestedValue, valueFields, valueOptions,
  type SendOutcome, type Targets, type ValueField,
} from "@/lib/import/wizard";
import { checkExisting, finishImport, importChunk, startImport, type ImportTotals } from "./actions";

type Step = "what" | "file" | "columns" | "values" | "check" | "send";
type Decision = "retry" | "skip" | "stop";

interface Run {
  phase: "starting" | "sending" | "paused" | "finishing" | "done" | "stopped";
  importId: string | null;
  number: number | null;
  total: number;
  saved: number;
  error: { message: string; row?: number; atStart: boolean } | null;
  totals: ImportTotals | null;
}

const SOURCES = ["Paper bound book", "Paper bound book, volume 2", "Previous electronic bound book", "Spreadsheet bound book"];
const STOCK_KINDS = ITEM_KINDS.filter((k) => k !== "firearm");
const n = (x: number) => x.toLocaleString("en-US");
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

/** Calls the server, turning a lost connection into an error to show. */
async function safe<T extends object>(fn: () => Promise<T>): Promise<T | { error: string; row?: number }> {
  try {
    const r = await fn();
    return r ?? { error: "Caliber didn't answer. Try again." };
  } catch {
    return { error: "Caliber couldn't be reached. Check the internet connection, then try again. Rows already saved stay saved." };
  }
}

function download(name: string, csv: string) {
  // The byte order mark tells Excel the file is UTF-8, so names with accents read right.
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** The sheet to start on: the first visible one with rows to import. */
function firstSheet(book: Workbook): number {
  const i = book.sheets.findIndex((s) => !s.hidden && s.rows.length >= 2);
  if (i >= 0) return i;
  return Math.max(0, book.sheets.findIndex((s) => s.rows.length > 0));
}

export function Importer({ storeId, today, bookEnabled, isDemo }: {
  storeId: string;
  today: string;
  bookEnabled: boolean;
  isDemo: boolean;
}) {
  const [step, setStep] = useState<Step>("what");
  // 1. What's coming in
  const [kind, setKind] = useState<ImportKind>("firearms");
  const [wantBook, setWantBook] = useState(bookEnabled);
  const [wantInventory, setWantInventory] = useState(true);
  const [source, setSource] = useState("");
  const [defaultKind, setDefaultKind] = useState<ItemKind>("ammunition");
  const [defaultCondition, setDefaultCondition] = useState<"new" | "used">("new");
  const [whatError, setWhatError] = useState<string | null>(null);
  // 2. The file
  const [file, setFile] = useState<{ id: number; name: string; bytes: Uint8Array } | null>(null);
  const [book, setBook] = useState<Workbook | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lettersOk, setLettersOk] = useState(false);
  // 3. Columns
  const [headerChoice, setHeaderChoice] = useState<number | null>(null);
  const [edited, setEdited] = useState<{ basis: string; fields: (FieldKey | null)[] } | null>(null);
  // 4. Values
  const [choices, setChoices] = useState<ValueChoices>(noChoices);
  // 5. Check
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [plan, setPlan] = useState<RowPlan[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // 6. Import
  const [run, setRun] = useState<Run | null>(null);
  const outcome = useRef<SendOutcome>({ saved: new Map(), refused: new Map() });
  const decide = useRef<((d: Decision) => void) | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    heading.current?.focus();
  }, [step]);

  // Leaving the page part way through an import stops it: ask first.
  const busy = !!run && ["starting", "sending", "paused", "finishing"].includes(run.phase);
  useEffect(() => {
    if (!busy) return;
    const stay = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [busy]);

  const targets: Targets = useMemo(() => ({
    kind, toBook: kind === "firearms" && wantBook && bookEnabled, toInventory: kind === "stock" || wantInventory,
  }), [kind, wantBook, wantInventory, bookEnabled]);
  const sheet: Sheet | null = book?.sheets[sheetIndex] ?? null;
  const options: ImportOptions = {
    kind, toBook: targets.toBook, toInventory: targets.toInventory, source: source.trim(), fileName: file?.name ?? "",
    today, date1904: book?.date1904 ?? false, defaultKind, defaultCondition,
  };

  const auto = useMemo(() => (sheet
    ? restrictMatch(matchColumns(sheet, { kind, toBook: targets.toBook, today, date1904: book?.date1904 ?? false }, headerChoice ?? undefined), targets)
    : null), [sheet, kind, targets, today, book, headerChoice]);
  const basis = `${file?.id}|${sheetIndex}|${kind}|${targets.toBook}|${targets.toInventory}|${headerChoice}`;
  const fields = edited && edited.basis === basis ? edited.fields : auto?.fields ?? [];
  const match = auto ? { ...auto, fields } : null;
  const groups = requiredGroups(kind, targets.toBook);
  const missing = missingGroups(groups, fields);
  const valueList = match ? valueFields(targets, fields) : [];
  const offered = useMemo(() => fieldOptions(targets), [targets]);
  const statusHeader = match ? match.columns[fields.indexOf("status")]?.header ?? "" : "";
  const summary = useMemo(() => (plan ? summarize(plan) : null), [plan]);
  const steps: { key: Step; label: string }[] = [
    { key: "what", label: "What" }, { key: "file", label: "File" }, { key: "columns", label: "Columns" },
    ...(valueList.length ? [{ key: "values" as Step, label: "Values" }] : []),
    { key: "check", label: "Check" }, { key: "send", label: "Import" },
  ];
  const stepIndex = steps.findIndex((s) => s.key === step);

  // 1 -> 2
  function toFile() {
    if (kind === "firearms" && !targets.toBook && !targets.toInventory) {
      setWhatError("Choose where the firearms go: the bound book, inventory or both.");
      return;
    }
    if (targets.toBook && source.trim().length < 2) {
      setWhatError("Say where these firearms are recorded now, such as your paper bound book. Each line says so.");
      return;
    }
    if (targets.toBook && source.trim().length > 120) {
      setWhatError("Keep where they're recorded now under 120 characters.");
      return;
    }
    setWhatError(null);
    setStep("file");
  }

  async function open(f: File, as?: Encoding) {
    setFileError(null);
    setLettersOk(false);
    if (f.size > MAX_FILE_BYTES) {
      setFileError(`This file is ${(f.size / 1024 / 1024).toFixed(0)} MB. Caliber reads files up to 60 MB: save just the sheet you need, or split it.`);
      return;
    }
    setReading(true);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await read({ id: Date.now(), name: f.name, bytes }, as);
    } catch {
      setFileError("Caliber couldn't open this file. Try choosing it again.");
    } finally {
      setReading(false);
    }
  }

  async function read(f: { id: number; name: string; bytes: Uint8Array }, as?: Encoding) {
    try {
      const wb = await readSpreadsheet(f.bytes, f.name, as);
      if (!wb.sheets.some((s) => s.rows.length > 0)) {
        setFileError("This file has no rows in it. Check it's the right file.");
        return;
      }
      setFile(f);
      setBook(wb);
      setSheetIndex(firstSheet(wb));
      setHeaderChoice(null);
      setEdited(null);
      setChoices(noChoices());
      setPlan(null);
    } catch (e) {
      setFileError(e instanceof ImportFileError ? e.message
        : "Caliber couldn't read this file. Save it from your spreadsheet program as an Excel workbook (.xlsx) or CSV, then choose the new file.");
    }
  }

  async function reread(as: Encoding) {
    if (!file) return;
    setReading(true);
    try { await read({ ...file, id: Date.now() }, as); } finally { setReading(false); }
  }

  const tooLong = !!sheet && sheet.rows.some((r) => r.n > MAX_ROW_NUMBER);
  const dataRows = sheet && auto ? sheet.rows.length - (auto.headerIndex + 1) : 0;

  function toColumns() {
    if (!sheet || tooLong || dataRows < 1) return;
    setStep("columns");
  }

  function setField(col: number, f: FieldKey | null) {
    setEdited({ basis, fields: assignField(fields, col, f, targets) });
    setPlan(null);
  }

  function afterColumns() {
    if (missing.length) return;
    if (valueList.length) setStep("values");
    else void check();
  }

  async function check() {
    if (!sheet || !match) return;
    setStep("check");
    setChecking(true);
    setCheckError(null);
    setPlan(null);
    setConfirmed(false);
    // Let "Checking" show before the work starts.
    await new Promise((r) => window.setTimeout(r, 30));
    try {
      const drafts = draftRows(sheet, match, choices, options);
      const parts: Existing[] = [];
      for (const keys of keyBatches(lookupKeys(drafts))) {
        const res = await safe(() => checkExisting(storeId, keys));
        if ("error" in res) { setCheckError(res.error); return; }
        parts.push(res.existing);
      }
      setPlan(guardPractice(finishPlan(drafts, mergeExisting(parts), options), isDemo));
    } catch {
      setCheckError("Something went wrong checking the rows. Try again, or choose the file again.");
    } finally {
      setChecking(false);
    }
  }

  const wait = () => new Promise<Decision>((resolve) => { decide.current = resolve; });
  const answer = (d: Decision) => { const f = decide.current; decide.current = null; f?.(d); };

  async function send() {
    if (!plan || !file) return;
    const rows = plan.filter((r) => r.status === "ready" && r.send).map((r) => r.send!);
    if (!rows.length) return;
    const saved = new Map<number, number | null>();
    const refused = new Map<number, string>();
    outcome.current = { saved, refused };
    let state: Run = { phase: "starting", importId: null, number: null, total: rows.length, saved: 0, error: null, totals: null };
    const set = (patch: Partial<Run>) => { state = { ...state, ...patch }; setRun(state); };
    set({});
    setStep("send");

    let started: { id: string; number: number } | null = null;
    while (!started) {
      const res = await safe(() => startImport(storeId, {
        kind, toBook: targets.toBook, toInventory: targets.toInventory, fileName: file.name, source: options.source,
        rowsTotal: rows.reduce((m, r) => Math.max(m, r.row), 0),
      }));
      if (!("error" in res)) { started = res; break; }
      set({ phase: "paused", error: { message: res.error, atStart: true } });
      if (await wait() !== "retry") { setRun(null); setStep("check"); return; }
      set({ phase: "starting", error: null });
    }
    const id = started.id;
    set({ phase: "sending", importId: id, number: started.number });

    let queue = rows;
    let size = 250;
    let stopped = false;
    while (queue.length > 0) {
      const batch = sendBatches(queue, size)[0];
      markActive();
      const res = await safe(() => importChunk(storeId, id, batch));
      if ("error" in res) {
        // A slow batch is tried again in smaller pieces before asking.
        if (/took too long/i.test(res.error) && size > 10) { size = Math.max(10, Math.floor(size / 2)); continue; }
        set({ phase: "paused", error: { message: res.error, row: res.row, atStart: false } });
        const d = await wait();
        set({ phase: "sending", error: null });
        if (d === "retry") continue;
        if (d === "skip" && res.row !== undefined && batch.some((r) => r.row === res.row)) {
          refused.set(res.row, res.error);
          queue = queue.filter((r) => r.row !== res.row);
          set({ total: state.total - 1 });
          continue;
        }
        stopped = true;
        break;
      }
      for (const r of batch) if (!saved.has(r.row)) saved.set(r.row, null);
      for (const [row, line] of res.lines) saved.set(row, line);
      queue = queue.slice(batch.length);
      set({ saved: saved.size });
    }

    set({ phase: "finishing" });
    const skipped = plan.filter((r) => r.status === "skip").length;
    const problems = plan.filter((r) => r.status === "problem").length + refused.size;
    let fin = await safe(() => finishImport(storeId, id, skipped, problems));
    if ("error" in fin) fin = await safe(() => finishImport(storeId, id, skipped, problems));
    set({ phase: stopped ? "stopped" : "done", totals: "error" in fin ? null : fin.totals });
  }

  function startOver() {
    setRun(null);
    setPlan(null);
    setFile(null);
    setBook(null);
    setConfirmed(false);
    setStep("file");
  }

  const back = (to: Step) => <button type="button" className="alt" onClick={() => setStep(to)}>Back</button>;
  const h2 = (text: string) => <h2 ref={heading} tabIndex={-1}>{text}</h2>;

  return (
    <div className="stack">
      <ol className="wizard-steps" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s.key} aria-current={s.key === step ? "step" : undefined} className={i < stepIndex ? "done" : undefined}>{s.label}</li>
        ))}
      </ol>

      {step === "what" && (
        <section className="card stack">
          {h2("What are you bringing in?")}
          <fieldset className="plain stack">
            <legend className="sr-only">What the file holds</legend>
            <div>
              <label className="check"><input type="radio" name="kind" checked={kind === "firearms"} onChange={() => setKind("firearms")} /> Firearms on hand</label>
              <p className="fine">One row per firearm, with its serial number. From your paper bound book, another program, or a spreadsheet.</p>
            </div>
            <div>
              <label className="check"><input type="radio" name="kind" checked={kind === "stock"} onChange={() => setKind("stock")} /> Other stock: ammunition, optics, parts, accessories, apparel</label>
              <p className="fine">One row per item, with how many you have.</p>
            </div>
          </fieldset>

          {kind === "firearms" && (
            <fieldset className="plain stack">
              <legend>Where they go</legend>
              <div>
                <label className="check">
                  <input type="checkbox" checked={wantBook && bookEnabled} disabled={!bookEnabled} onChange={(e) => setWantBook(e.target.checked)} />
                  The bound book: each firearm gets a line, brought forward from your old record
                </label>
                {!bookEnabled && (
                  <p className="fine">Your bound book isn&apos;t on yet. <Link href={`/dashboard/settings?store=${storeId}#book`}>Turn it on in Settings</Link> first to bring firearms into it.</p>
                )}
              </div>
              <label className="check">
                <input type="checkbox" checked={wantInventory} onChange={(e) => setWantInventory(e.target.checked)} />
                Inventory: each firearm becomes an item{targets.toBook ? ", tied to its line" : ""}
              </label>
            </fieldset>
          )}

          {targets.toBook && (
            <div>
              <label htmlFor="imp-source">Where are these firearms recorded now?</label>
              <input id="imp-source" list="imp-sources" value={source} maxLength={120} onChange={(e) => setSource(e.target.value)} placeholder="Paper bound book, volume 2" />
              <datalist id="imp-sources">{SOURCES.map((s) => <option key={s} value={s} />)}</datalist>
              <p className="fine">Each new line says it was brought forward from here, with the page and line from the file (or its row), so an inspector can find it in the old record.</p>
            </div>
          )}

          {targets.toInventory && (
            <div className="two">
              {kind === "stock" && (
                <div>
                  <label htmlFor="imp-kind">Kind of item, for rows that don&apos;t say</label>
                  <select id="imp-kind" value={defaultKind} onChange={(e) => setDefaultKind(e.target.value as ItemKind)}>
                    {STOCK_KINDS.map((k) => <option key={k} value={k}>{ITEM_KIND_LABEL[k]}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="imp-condition">New or used, for rows that don&apos;t say</label>
                <select id="imp-condition" value={defaultCondition} onChange={(e) => setDefaultCondition(e.target.value as "new" | "used")}>
                  <option value="new">New</option>
                  <option value="used">Used</option>
                </select>
              </div>
            </div>
          )}

          {whatError && <p className="err" role="alert">{whatError}</p>}
          <div className="row"><button type="button" onClick={toFile}>Next: choose the file</button></div>
        </section>
      )}

      {step === "file" && (
        <section className="card stack">
          {h2("Choose the file")}
          <p>An Excel workbook (.xlsx) or a CSV file. Most programs can save one: look for Export, Download or Save As.</p>
          <label
            className={`drop${dragging ? " over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) void open(f); }}
          >
            <span><b>Drag the file here</b>, or choose it:</span>
            <input type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt,.xls,.htm,.html" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ""; }} />
          </label>
          <p className="muted">The file is read on this computer. Only the rows you import are sent to Caliber.</p>
          {reading && <p role="status">Reading the file…</p>}
          {fileError && <p className="err" role="alert">{fileError}</p>}

          {book && file && sheet && !reading && (
            <div className="stack">
              <p><b>{file.name}</b>{book.format === "csv" && book.encoding ? <span className="muted"> · read as {book.encoding === "Mac" ? "Mac text" : book.encoding}</span> : null}</p>
              {book.sheets.length > 1 && (
                <div>
                  <label htmlFor="imp-sheet">Sheet</label>
                  <select id="imp-sheet" value={sheetIndex} onChange={(e) => { setSheetIndex(Number(e.target.value)); setHeaderChoice(null); setEdited(null); setPlan(null); }}>
                    {book.sheets.map((s, i) => (
                      <option key={i} value={i} disabled={s.rows.length === 0}>
                        {s.name}{s.hidden ? " (hidden)" : ""}: {s.rows.length ? plural(s.rows.length, "row", "rows") : "empty"}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {book.guessed && book.samples && book.samples.length > 0 && !lettersOk && (
                <div className="panel note">
                  <p>Check a few words with special letters, as Caliber read them: <b>{book.samples.join(", ")}</b></p>
                  <div className="row">
                    <button type="button" className="alt small" onClick={() => setLettersOk(true)}>They look right</button>
                    <button type="button" className="alt small" onClick={() => void reread(book.encoding === "Mac" ? "Windows-1252" : "Mac")}>
                      They look wrong: read it as {book.encoding === "Mac" ? "Windows" : "Mac"} text
                    </button>
                  </div>
                </div>
              )}
              {book.uncalculated > 0 && (
                <p className="panel alert">
                  {plural(book.uncalculated, "cell is a formula", "cells are formulas")} with no saved value (the program that made the file didn&apos;t work them out), so {book.uncalculated === 1 ? "it reads" : "they read"} as blank. Open the file in Excel or Google Sheets, save it, and choose it again.
                </p>
              )}
              {tooLong && (
                <p className="err" role="alert">This sheet goes past row {n(MAX_ROW_NUMBER)}. Caliber imports up to {n(MAX_ROW_NUMBER)} rows at a time: split it into smaller files and import each one.</p>
              )}
              {!tooLong && dataRows < 1 && <p className="err" role="alert">This sheet has headings but no rows under them.</p>}
            </div>
          )}

          <p className="muted">
            No file yet? Start from a template: <a href={`/dashboard/import/template?store=${storeId}&kind=${kind}`} download={templateName(kind, false)}>blank {kind === "firearms" ? "firearm" : "stock"} list (CSV)</a>.
            {isDemo && <> Or try the <a href={`/dashboard/import/template?store=${storeId}&kind=${kind}&practice=1`} download={templateName(kind, true)}>practice file</a> in this demo store.</>}
          </p>
          <div className="row">
            {back("what")}
            <button type="button" onClick={toColumns} disabled={!sheet || reading || tooLong || dataRows < 1}>Next: match the columns</button>
          </div>
        </section>
      )}

      {step === "columns" && sheet && match && (
        <section className="card stack">
          {h2("Match the columns")}
          <p>Caliber matched the columns it recognized. Check each one, and change any that are wrong.</p>
          <div>
            <label htmlFor="imp-header">The headings are in</label>
            <select id="imp-header" value={headerChoice ?? match.headerIndex} onChange={(e) => { setHeaderChoice(Number(e.target.value)); setPlan(null); }}>
              {sheet.rows.slice(0, 30).map((r, i) => (
                <option key={i} value={i}>Row {r.n}: {r.cells.map((c) => cellText(c)).filter(Boolean).slice(0, 4).join(" · ").slice(0, 80)}</option>
              ))}
              <option value={-1}>No heading row: the first row is a firearm or item</option>
            </select>
          </div>
          <ul className="checklist" aria-label="Needed">
            {groups.map((g) => {
              const has = g.any.some((k) => fields.includes(k));
              return <li key={g.label} className={has ? "ok" : "todo"}>{g.label}{has ? "" : ": choose the column that has it"}</li>;
            })}
          </ul>
          {match.notes.length > 0 && <ul className="muted">{match.notes.map((t) => <li key={t}>{t}</li>)}</ul>}
          <div className="scroll">
            <table className="map-table">
              <thead><tr><th>Column</th><th>Heading</th><th>First values</th><th>Goes to</th></tr></thead>
              <tbody>
                {match.columns.filter((c) => c.samples.length > 0 || !c.header.startsWith("Column ")).map((c) => (
                  <tr key={c.index}>
                    <td>{c.letter}</td>
                    <td>{c.header}</td>
                    <td className="samples">{c.samples.join(" · ") || "(empty)"}</td>
                    <td>
                      <select aria-label={`Column ${c.letter} goes to`} value={fields[c.index] ?? ""} onChange={(e) => setField(c.index, (e.target.value || null) as FieldKey | null)}>
                        <option value="">Leave out</option>
                        {groupOptions(offered).map(([group, list]) => (
                          <optgroup key={group} label={group}>
                            {list.map((f) => {
                              const at = fields.findIndex((x, i) => x === f.key && i !== c.index);
                              return <option key={f.key} value={f.key}>{f.label}{at >= 0 && !f.multi ? ` (now column ${match.columns[at].letter})` : ""}</option>;
                            })}
                          </optgroup>
                        ))}
                      </select>
                      {fields[c.index] && offered.find((f) => f.key === fields[c.index])?.hint && (
                        <p className="fine" style={{ marginLeft: 0 }}>{offered.find((f) => f.key === fields[c.index])!.hint}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && <p className="err">Choose a column for: {missing.join(", ")}.</p>}
          <div className="row">
            {back("file")}
            <button type="button" onClick={afterColumns} disabled={missing.length > 0}>{valueList.length ? "Next: check the values" : "Next: check the rows"}</button>
          </div>
        </section>
      )}

      {step === "values" && sheet && match && (
        <section className="card stack">
          {h2("Check the values")}
          <p>Each different value in these columns, and how Caliber will read it. Change any that are wrong.</p>
          {valueList.map((f) => (
            <ValueTable
              key={f} field={f} values={distinctValues(sheet, match, f as FieldKey)}
              columns={match.columns.filter((c) => fields[c.index] === f).map((c) => `${c.letter} (${c.header})`).join(", ")}
              pick={(v) => choicesFor(choices, f)[valueKey(v)] ?? suggestedValue(f, v, options, statusHeader)}
              optionsFor={(v) => valueOptions(f, targets, v)}
              onPick={(v, c) => { setChoices((x) => choose(x, f, v, c)); setPlan(null); }}
            />
          ))}
          <div className="row">
            {back("columns")}
            <button type="button" onClick={() => void check()}>Next: check the rows</button>
          </div>
        </section>
      )}

      {step === "check" && (
        <section className="card stack">
          {h2("Check before importing")}
          {checking && <p role="status">Checking {plural(Math.max(0, dataRows), "row", "rows")} against the rules and against what&apos;s already in Caliber…</p>}
          {checkError && (
            <div className="panel alert" role="alert">
              <p>{checkError}</p>
              <div className="row"><button type="button" onClick={() => void check()}>Try again</button></div>
            </div>
          )}
          {plan && summary && sheet && match && (
            <CheckResults
              plan={plan} summary={summary} targets={targets} isDemo={isDemo}
              onFixList={() => download(downloadName(file?.name ?? "", "rows-to-fix", today), fixListCsv(sheet, match, plan))}
            />
          )}
          {plan && summary && summary.ready > 0 && summary.lines > 0 && (
            <label className="check">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              I&apos;ve checked the preview. Write {plural(summary.lines, "line", "lines")} in the bound book: bound book lines are permanent (a mistake is fixed with a correction).
            </label>
          )}
          <div className="row">
            {back(valueList.length ? "values" : "columns")}
            {plan && summary && summary.ready > 0 && (
              <button type="button" onClick={() => void send()} disabled={checking || (summary.lines > 0 && !confirmed)}>
                Import {plural(summary.ready, "row", "rows")}
              </button>
            )}
          </div>
        </section>
      )}

      {step === "send" && run && (
        <section className="card stack">
          {h2(run.phase === "done" ? `Import #${run.number} is done` : run.phase === "stopped" ? `Import #${run.number} stopped part way` : "Importing…")}
          {(run.phase === "starting" || run.phase === "sending" || run.phase === "finishing" || (run.phase === "paused" && !run.error?.atStart)) && (
            <>
              <progress className="import-progress" max={Math.max(1, run.total)} value={run.saved} />
              <p role="status">
                {run.phase === "finishing" ? "Finishing up…" : run.phase === "starting" ? "Starting…" : `Saved ${n(run.saved)} of ${plural(run.total, "row", "rows")}.`}
                {run.phase !== "paused" && " Keep this page open until it's done."}
              </p>
            </>
          )}
          {run.phase === "paused" && run.error && (
            <div className="panel alert" role="alert">
              <p><b>{run.error.atStart ? "The import didn't start." : "The import stopped at a problem."}</b> {run.error.message}</p>
              {!run.error.atStart && <p>Rows saved so far stay saved. Sending again never adds a row twice.</p>}
              <div className="row">
                <button type="button" onClick={() => answer("retry")}>Try again</button>
                {!run.error.atStart && run.error.row !== undefined && (
                  <button type="button" className="alt" onClick={() => answer("skip")}>Leave out row {run.error.row} and go on</button>
                )}
                <button type="button" className="alt" onClick={() => answer("stop")}>{run.error.atStart ? "Go back" : "Stop here"}</button>
              </div>
            </div>
          )}
          {(run.phase === "done" || run.phase === "stopped") && (
            <Finished
              run={run} plan={plan ?? []} outcome={outcome.current} targets={targets} storeId={storeId}
              onReport={() => download(downloadName(file?.name ?? "", `import-${run.number}-report`, today), reportCsv(plan ?? [], outcome.current))}
              onFixList={() => sheet && match && download(downloadName(file?.name ?? "", "rows-to-fix", today), fixListCsv(sheet, match, plan ?? [], outcome.current.refused))}
              onAgain={startOver}
            />
          )}
        </section>
      )}
    </div>
  );
}

/** The fields by group, in the order they're offered. */
function groupOptions(fields: FieldDef[]): [string, FieldDef[]][] {
  const m = new Map<string, FieldDef[]>();
  for (const f of fields) m.set(f.group, [...(m.get(f.group) ?? []), f]);
  return [...m.entries()];
}

function choicesFor(c: ValueChoices, f: ValueField): Record<string, string> {
  return c[f] as Record<string, string>;
}

const SHOWN_VALUES = 200;

function ValueTable({ field, values, columns, pick, optionsFor, onPick }: {
  field: ValueField;
  values: { value: string; key: string; count: number }[];
  columns: string;
  pick: (v: string) => string;
  optionsFor: (v: string) => { value: string; label: string }[];
  onPick: (v: string, choice: string) => void;
}) {
  return (
    <div className="stack tight">
      <h3>{VALUE_FIELD_TITLE[field]} <span className="muted">· column {columns}</span></h3>
      <div className="scroll">
        <table>
          <thead><tr><th>In the file</th><th className="num">Rows</th><th>Read as</th></tr></thead>
          <tbody>
            {values.slice(0, SHOWN_VALUES).map((v) => (
              <tr key={v.key}>
                <td>{v.value}</td>
                <td className="num">{n(v.count)}</td>
                <td>
                  <select aria-label={`Read "${v.value}" as`} value={pick(v.value)} onChange={(e) => onPick(v.value, e.target.value)}>
                    {optionsFor(v.value).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {values.length > SHOWN_VALUES && <p className="muted">And {plural(values.length - SHOWN_VALUES, "more value", "more values")}, read as Caliber suggests.</p>}
    </div>
  );
}

const SHOWN_PROBLEMS = 100;

function CheckResults({ plan, summary, targets, isDemo, onFixList }: {
  plan: RowPlan[];
  summary: ReturnType<typeof summarize>;
  targets: Targets;
  isDemo: boolean;
  onFixList: () => void;
}) {
  const problems = plan.filter((r) => r.status === "problem");
  const ready = plan.filter((r) => r.status === "ready");
  const will = [
    summary.lines ? `write ${plural(summary.lines, "line", "lines")} in the bound book` : "",
    summary.items ? `add ${plural(summary.items, "item", "items")} to inventory` : "",
    summary.links ? `tie ${plural(summary.links, "firearm", "firearms")} already in Caliber to ${summary.links === 1 ? "its" : "their"} new ${targets.toBook && targets.toInventory ? "line or item" : targets.toBook ? "line" : "item"}` : "",
  ].filter(Boolean);
  return (
    <div className="stack">
      <div className="stats">
        <div><b>{n(summary.ready)}</b><span className="muted">Ready to import</span></div>
        <div className={summary.problems ? "alert" : undefined}><b>{n(summary.problems)}</b><span className="muted">Need fixing</span></div>
        <div><b>{n(summary.skipped)}</b><span className="muted">Left out</span></div>
      </div>
      {summary.ready > 0
        ? <p>Importing will {will.length > 2 ? `${will.slice(0, -1).join(", ")}, and ${will[will.length - 1]}` : will.join(" and ")}.{isDemo ? " This is a demo store, so it's only practice." : ""}</p>
        : <p className="err">No rows are ready to import. {summary.problems ? "Fix the rows below in the file, then choose it again." : "Everything in this file is already in Caliber or has left the store."}</p>}
      {summary.ready > 0 && summary.problems > 0 && (
        <p>The {plural(summary.problems, "row", "rows")} that need fixing will be left out. Fix them in the file and import it again afterwards: rows already brought in are found and left out then.</p>
      )}

      {problems.length > 0 && (
        <div className="stack tight">
          <h3>Need fixing</h3>
          <div className="scroll">
            <table>
              <thead><tr><th>Row</th><th>Column</th><th>What to fix</th></tr></thead>
              <tbody>
                {problems.slice(0, SHOWN_PROBLEMS).map((r) => (
                  <tr key={r.row}><td>{r.row}</td><td>{r.column ?? ""}</td><td>{r.reason}<br /><span className="muted">{r.label}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {problems.length > SHOWN_PROBLEMS && <p className="muted">And {plural(problems.length - SHOWN_PROBLEMS, "more row", "more rows")}: download the list to see them all.</p>}
          <div className="row"><button type="button" className="alt" onClick={onFixList}>Download the rows to fix (CSV)</button></div>
        </div>
      )}

      {summary.warnings.length > 0 && (
        <details className="card">
          <summary>Changes and things to know ({n(summary.warnings.reduce((x, w) => x + w.rows.length, 0))})</summary>
          <div><ul>{summary.warnings.map((w) => <li key={w.text}>{w.text} <span className="muted">({rowList(w.rows)})</span></li>)}</ul></div>
        </details>
      )}
      {summary.skipReasons.length > 0 && (
        <details className="card">
          <summary>Left out ({n(summary.skipped)})</summary>
          <div><ul>{summary.skipReasons.map((s) => <li key={s.reason}>{s.reason} <span className="muted">({rowList(s.rows)})</span></li>)}</ul></div>
        </details>
      )}

      {ready.length > 0 && <Preview rows={ready.slice(0, 8)} targets={targets} more={ready.length - 8} />}
    </div>
  );
}

function Preview({ rows, targets, more }: { rows: RowPlan[]; targets: Targets; more: number }) {
  const book = targets.toBook;
  return (
    <div className="stack tight">
      <h3>Preview</h3>
      <div className="scroll">
        <table>
          <thead>
            {book
              ? <tr><th>Row</th><th>Firearm</th><th>Serial</th><th>Type, caliber</th><th>Received</th><th>From</th><th>Brought forward from</th></tr>
              : <tr><th>Row</th><th>Item</th><th>Kind</th><th className="num">Qty</th><th className="num">Cost</th><th className="num">Price</th><th>SKU or UPC</th></tr>}
          </thead>
          <tbody>
            {rows.map((r) => {
              const e = r.send?.entry, it = r.send?.item;
              if (book) {
                return (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td>{e ? `${e.manufacturer} ${e.model}` : r.label}{e?.importer ? <span className="muted"> (imported by {e.importer})</span> : null}</td>
                    <td>{e?.serial ?? r.serial}</td>
                    <td>{e ? `${e.type}, ${e.caliber}` : ""}</td>
                    <td>{e ? formatDay(e.acquired_on) : ""}</td>
                    <td>{e ? [e.acquired_from_name, e.acquired_from_license ?? e.acquired_from_address].filter(Boolean).join(", ") : <span className="muted">Already in the book</span>}</td>
                    <td>{e?.brought_forward ?? ""}</td>
                  </tr>
                );
              }
              return (
                <tr key={r.row}>
                  <td>{r.row}</td>
                  <td>{it?.name ?? r.label}{it?.serial ? <span className="muted"> · serial {it.serial}</span> : null}</td>
                  <td>{it ? ITEM_KIND_LABEL[it.kind] : "Tied to its line"}</td>
                  <td className="num">{it ? n(it.quantity) : ""}</td>
                  <td className="num">{it?.cost_cents != null ? formatMoney(it.cost_cents) : ""}</td>
                  <td className="num">{it?.price_cents != null ? formatMoney(it.price_cents) : ""}</td>
                  <td>{[it?.sku, it?.upc].filter(Boolean).join(" · ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {more > 0 && <p className="muted">And {plural(more, "more row", "more rows")}.</p>}
    </div>
  );
}

function Finished({ run, plan, outcome, targets, storeId, onReport, onFixList, onAgain }: {
  run: Run;
  plan: RowPlan[];
  outcome: SendOutcome;
  targets: Targets;
  storeId: string;
  onReport: () => void;
  onFixList: () => void;
  onAgain: () => void;
}) {
  const t = run.totals;
  const lines = t?.lines ?? [...outcome.saved.values()].filter((x) => x !== null).length;
  const items = t?.items ?? plan.filter((r) => outcome.saved.has(r.row) && r.send?.item).length;
  const skipped = plan.filter((r) => r.status === "skip").length;
  const problems = plan.filter((r) => r.status === "problem").length + outcome.refused.size;
  const notSent = run.total - outcome.saved.size;
  const href = `/dashboard/import/${run.importId}?store=${storeId}`;
  return (
    <div className="stack">
      <div className="stats">
        {targets.toBook && <div><b>{n(lines)}</b><span className="muted">Bound book lines written{t?.first ? ` (${t.first === t.last ? `line ${t.first}` : `lines ${t.first} to ${t.last}`})` : ""}</span></div>}
        {targets.toInventory && <div><b>{n(items)}</b><span className="muted">Inventory items added</span></div>}
        <div><b>{n(skipped)}</b><span className="muted">Left out</span></div>
        <div className={problems ? "alert" : undefined}><b>{n(problems)}</b><span className="muted">Need fixing</span></div>
      </div>
      {run.phase === "stopped" && notSent > 0 && (
        <p>{plural(notSent, "row wasn't", "rows weren't")} sent. To bring {notSent === 1 ? "it" : "them"} in, import the same file again: rows already here are found and left out.</p>
      )}
      {t === null && <p className="muted">Caliber couldn&apos;t record the totals for this import. Open its page to close it.</p>}
      {lines > 0 && (
        <div className="panel note">
          <p><b>Next: close out the old record.</b> Each firearm brought forward needs &ldquo;Transferred to electronic record&rdquo; and the date as its disposition in the old book. The import&apos;s page lists them all, with each one&apos;s new line number, ready to print.</p>
          <Link className="btn" href={`${href}#close-out`}>Open the close-out list</Link>
        </div>
      )}
      {problems > 0 && (
        <p>Fix the {plural(problems, "row", "rows")} that need it in the file and import it again: what&apos;s already here is left out. <button type="button" className="alt small" onClick={onFixList}>Download the rows to fix</button></p>
      )}
      <div className="row">
        <button type="button" onClick={onReport}>Download the report (CSV)</button>
        <Link className="btn alt" href={href}>Open import #{run.number}</Link>
        <button type="button" className="alt" onClick={onAgain}>Import another file</button>
      </div>
    </div>
  );
}
