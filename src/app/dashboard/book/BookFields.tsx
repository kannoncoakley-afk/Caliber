"use client";

import { useRef, useState } from "react";
import { DISPOSED_KIND_LABEL, DISPOSED_KINDS, FIREARM_TYPES, PMF } from "@/lib/book";
import type { DisposedKind } from "@/lib/types";
import { formatDay } from "@/lib/dates";

export interface Source { name: string; address: string | null; license: string | null }

const hint = (t: React.ReactNode) => <p className="fine" style={{ marginLeft: 0 }}>{t}</p>;

const CALIBERS = ["9mm", ".380 ACP", ".45 ACP", ".40 S&W", "10mm", ".357 Magnum", ".38 Special", ".44 Magnum", ".22 LR",
  ".22 WMR", "5.56 NATO", ".223 Rem", ".308 Win", "7.62x39", "6.5 Creedmoor", ".300 Blackout", ".30-06", ".270 Win",
  "12 GA", "20 GA", ".410 bore", "Multi"];

export interface EntryDefaults {
  manufacturer: string; importer: string; model: string; serial: string; type: string; caliber: string;
  acquired_on: string; acquired_from_name: string; acquired_from_address: string; acquired_from_license: string;
  carried: boolean; brought_forward: string; note: string;
}

/** The fields of a new line: the firearm, and who it came from. Picking a source used before fills in their details. */
export function EntryFields({ d, today, sources, startedOn }: { d: EntryDefaults; today: string; sources: Source[]; startedOn?: string }) {
  const license = useRef<HTMLInputElement>(null);
  const address = useRef<HTMLTextAreaElement>(null);
  const [carried, setCarried] = useState(d.carried);
  const [received, setReceived] = useState(d.acquired_on);
  const beforeBook = !!startedOn && !!received && received < startedOn;
  const fill = (name: string) => {
    const s = sources.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!s || !license.current || !address.current) return;
    if (!license.current.value && !address.current.value) {
      license.current.value = s.license ?? "";
      address.current.value = s.address ?? "";
    }
  };
  return (
    <>
      <fieldset className="plain stack">
        <legend className="sr-only">The firearm</legend>
        <h2>The firearm</h2>
        <div className="two">
          <div><label htmlFor="manufacturer">Manufacturer</label>
            <input id="manufacturer" name="manufacturer" required maxLength={120} defaultValue={d.manufacturer} list="makers" autoComplete="off" />
            {hint(<>Privately made: write &ldquo;{PMF}&rdquo;.</>)}</div>
          <div><label htmlFor="importer">Importer (if imported)</label>
            <input id="importer" name="importer" maxLength={120} defaultValue={d.importer} autoComplete="off" />
            {hint("As marked on the firearm, such as Century Arms.")}</div>
        </div>
        <datalist id="makers"><option value={PMF} /></datalist>
        <div className="two">
          <div><label htmlFor="model">Model</label>
            <input id="model" name="model" required maxLength={80} defaultValue={d.model} autoComplete="off" />
            {hint("If it has none, write None.")}</div>
          <div><label htmlFor="serial">Serial number</label>
            <input id="serial" name="serial" required maxLength={60} defaultValue={d.serial} autoComplete="off" autoCapitalize="characters" spellCheck={false}
              autoFocus={!d.serial} style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", letterSpacing: ".04em" }} />
            {hint("Exactly as marked. Read it off the firearm, not the box. None (some made before 1968): write NSN.")}</div>
        </div>
        <div className="two">
          <div><label htmlFor="type">Type</label>
            <input id="type" name="type" required maxLength={40} defaultValue={d.type} list="types" autoComplete="off" />
            <datalist id="types">{FIREARM_TYPES.map((t) => <option key={t} value={t} />)}</datalist></div>
          <div><label htmlFor="caliber">Caliber or gauge</label>
            <input id="caliber" name="caliber" required maxLength={40} defaultValue={d.caliber} list="calibers" autoComplete="off" />
            <datalist id="calibers">{CALIBERS.map((c) => <option key={c} value={c} />)}</datalist>
            {hint("A frame or receiver that takes several: write Multi.")}</div>
        </div>
      </fieldset>

      <fieldset className="plain stack">
        <legend className="sr-only">Received</legend>
        <h2>Received</h2>
        <div className="two">
          <div><label htmlFor="acquired_on">Date received</label>
            <input id="acquired_on" name="acquired_on" type="date" required max={today} defaultValue={d.acquired_on}
              onChange={(e) => {
                const v = e.currentTarget.value;
                // A firearm received before the electronic book started is brought forward from the old book.
                if (startedOn && v && v < startedOn && !beforeBook) setCarried(true);
                setReceived(v);
              }} />
            {beforeBook && hint(`Before your electronic book started on ${formatDay(startedOn!)}. If it's in your old book, bring it forward below.`)}</div>
          <div><label htmlFor="acquired_from_name">Received from</label>
            <input id="acquired_from_name" name="acquired_from_name" required maxLength={160} defaultValue={d.acquired_from_name}
              list="sources" autoComplete="off" onChange={(e) => fill(e.currentTarget.value)} />
            <datalist id="sources">{sources.map((s) => <option key={s.name} value={s.name} />)}</datalist>
            {hint("A business or person's name. Pick one you've used before to fill in their details.")}</div>
        </div>
        <div className="two">
          <div><label htmlFor="acquired_from_license">Their license number (a licensee)</label>
            <input ref={license} id="acquired_from_license" name="acquired_from_license" maxLength={40} defaultValue={d.acquired_from_license}
              autoComplete="off" placeholder="1-23-456-78-9A-12345" spellCheck={false} /></div>
          <div><label htmlFor="acquired_from_address">Their address (anyone else)</label>
            <textarea ref={address} id="acquired_from_address" name="acquired_from_address" rows={2} maxLength={300} defaultValue={d.acquired_from_address} /></div>
        </div>
        {hint("A licensee (a distributor or another shop): name and license number. Anyone else: name and address.")}
        <label className="check">
          <input type="checkbox" name="carried" checked={carried} onChange={(e) => setCarried(e.currentTarget.checked)} />
          Already in my old bound book (bringing it forward)
        </label>
        {carried && (
          <div><label htmlFor="brought_forward">Where it&apos;s recorded now</label>
            <input id="brought_forward" name="brought_forward" required maxLength={200} defaultValue={d.brought_forward} placeholder="Paper book, page 12, line 7" />
            {hint("Use the date received and source from the old book. Then write \"Transferred to electronic record\" and today's date as its disposition there.")}</div>
        )}
        <div><label htmlFor="note">Note (optional)</label>
          <input id="note" name="note" maxLength={500} defaultValue={d.note} /></div>
      </fieldset>
    </>
  );
}

export interface DisposeDefaults { kind: DisposedKind; name: string; address: string; license: string }

/** Where the firearm went. The fields change with the kind of disposition. */
export function DisposeFields({ d, today, minDate, numbered4473 }: { d: DisposeDefaults; today: string; minDate: string; numbered4473: boolean }) {
  const [kind, setKind] = useState<DisposedKind>(d.kind);
  const same = kind === d.kind;
  return (
    <>
      <fieldset className="plain stack">
        <legend><b>What happened to it</b></legend>
        <div style={{ display: "grid", gap: 2 }}>
          {DISPOSED_KINDS.map((k) => (
            <label key={k} className="check">
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} /> {DISPOSED_KIND_LABEL[k]}
            </label>
          ))}
        </div>
      </fieldset>
      <div style={{ maxWidth: 260 }}><label htmlFor="disposed_on">Date</label>
        <input id="disposed_on" name="disposed_on" type="date" required min={minDate} max={today} defaultValue={today} /></div>
      {kind === "lost_stolen" ? (
        <>
          <div className="two">
            <div><label htmlFor="incident">ATF incident number</label>
              <input id="incident" name="incident" required maxLength={60} autoComplete="off" />
              {hint("From your theft or loss report to ATF (Form 3310.11).")}</div>
            <div><label htmlFor="police_report">Police report number (optional)</label>
              <input id="police_report" name="police_report" maxLength={60} autoComplete="off" /></div>
          </div>
          <p className="panel alert" role="note">Report a theft or loss to ATF (1-888-930-9275 and Form 3310.11) and your local police within 48 hours of finding out. If the firearm turns up later, log it again as received.</p>
        </>
      ) : (
        <>
          <div className="two">
            <div><label htmlFor="name">{kind === "sale" ? "Buyer's name" : kind === "licensee" ? "Licensee's name" : "Name"}</label>
              <input id="name" name="name" required maxLength={160} autoComplete="off" defaultValue={same ? d.name : ""} key={`n-${kind}`} /></div>
            {kind === "sale" ? (
              <div><label htmlFor="form4473">Form 4473 number{numbered4473 ? "" : " (optional)"}</label>
                <input id="form4473" name="form4473" maxLength={40} autoComplete="off" />
                {hint(numbered4473 ? "You number your 4473s, so the number can stand in for the address." : "Optional: the address below is what the book needs.")}</div>
            ) : (
              <div><label htmlFor="license">License number{kind === "licensee" ? "" : " (if a licensee)"}</label>
                <input id="license" name="license" required={kind === "licensee"} maxLength={40} autoComplete="off" spellCheck={false}
                  placeholder="1-23-456-78-9A-12345" defaultValue={same ? d.license : ""} key={`l-${kind}`} /></div>
            )}
          </div>
          <div><label htmlFor="address">{kind === "sale" ? "Buyer's address, as on the 4473" : "Address"}{kind === "licensee" ? " (optional)" : ""}</label>
            <textarea id="address" name="address" rows={2} maxLength={300} defaultValue={same ? d.address : ""} key={`a-${kind}`}
              required={kind === "sale" && !numbered4473} /></div>
        </>
      )}
    </>
  );
}
