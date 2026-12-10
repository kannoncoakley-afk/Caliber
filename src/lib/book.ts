/**
 * The bound book (A&D record, 27 CFR 478.125(e)): one line per firearm, received and later
 * disposed of. Everything here is plain logic: deadlines and late flags, the "needs logging"
 * list, alerts for multiple handgun sales, the lines as first written (behind corrections),
 * form checks, prefill from an order's description, and the printed and downloaded layouts.
 * The database enforces the rules that matter most (update 0006); these helpers explain them.
 */
import { addDays, daysBetween, isDateString, localDate } from "@/lib/dates";
import type { BookCorrection, BookEntry, DisposedKind, InventoryItem, Transfer, WorkTicket } from "@/lib/types";

export const DISPOSED_KIND_LABEL: Record<DisposedKind, string> = {
  sale: "Sold or transferred to a customer (Form 4473)",
  licensee: "To another licensee (FFL)",
  return: "Returned to the person who left it",
  lost_stolen: "Lost or stolen",
  other: "Other (a person or agency, with their address)",
};

export const DISPOSED_KIND_SHORT: Record<DisposedKind, string> = {
  sale: "Sold",
  licensee: "To a licensee",
  return: "Returned",
  lost_stolen: "Lost or stolen",
  other: "Other",
};

export const DISPOSED_KINDS = Object.keys(DISPOSED_KIND_LABEL) as DisposedKind[];

/** Types as ATF expects to read them. Staff can type another. */
export const FIREARM_TYPES = [
  "Pistol", "Revolver", "Rifle", "Shotgun", "Receiver", "Frame", "Derringer", "Pistol grip firearm",
  "Combination gun", "Short-barreled rifle", "Short-barreled shotgun", "Silencer", "Machine gun",
  "Any other weapon", "Destructive device",
];

/** Written as the serial when a firearm has none (some made before 1968). */
export const NO_SERIAL = ["NSN", "NONE", "N/A", "NA", "NO SERIAL", "NO SN", "UNKNOWN"];

/** Written as the manufacturer of a privately made firearm. */
export const PMF = "Privately made firearm (PMF)";

// Business days and deadlines ---------------------------------------------------------

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Weekdays the store is open (0 = Sunday), from its pickup hours. With none set, every day counts. */
export function openWeekdays(hours: Record<string, string[]> | null | undefined): number[] {
  const open = DAY_KEYS.flatMap((k, i) => ((hours?.[k] ?? []).length > 0 ? [i] : []));
  return open.length ? open : [0, 1, 2, 3, 4, 5, 6];
}

/** The first day after `day` that the store is open. */
export function nextBusinessDay(day: string, open: number[]): string {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(day, i);
    if (open.includes(weekday(d))) return d;
  }
  return addDays(day, 1);
}

/** Days the store is open from one date to another, counting both. */
export function businessDaysBetween(from: string, to: string, open: number[]): number {
  if (to < from) return businessDaysBetween(to, from, open);
  const span = daysBetween(from, to);
  if (span > 70) return span; // far apart either way; no need to count
  let n = 0;
  for (let i = 0; i <= span; i++) if (open.includes(weekday(addDays(from, i)))) n++;
  return n;
}

/** A firearm received goes in the book by the close of the next business day. */
export const acquisitionDue = (receivedOn: string, open: number[]) => nextBusinessDay(receivedOn, open);

/** Where it went goes in the book within 7 days. */
export const dispositionDue = (disposedOn: string) => addDays(disposedOn, 7);

type Stamps = Pick<BookEntry, "acquired_on" | "entered_at" | "brought_forward" | "disposed_on" | "disposed_entered_at">;

/** Which halves of a line were written after their deadline. Lines brought forward from a paper book aren't late. */
export function lateFlags(e: Stamps, tz: string, open: number[]): { acquisition: boolean; disposition: boolean } {
  return {
    acquisition: !e.brought_forward && localDate(tz, new Date(e.entered_at)) > acquisitionDue(e.acquired_on, open),
    disposition: !!e.disposed_on && !!e.disposed_entered_at
      && localDate(tz, new Date(e.disposed_entered_at)) > dispositionDue(e.disposed_on),
  };
}

// What still needs writing -----------------------------------------------------------

export interface BookTodo {
  key: string;
  action: "log" | "dispose";
  /** "Transfer #1042: Glock 19 for Alma Archer" */
  what: string;
  /** "Arrived Dec 7" */
  why: string;
  /** Deadline (YYYY-MM-DD). Null for a firearm carried over from before the electronic book, or one still here whose order was cancelled (due once it leaves). */
  due: string | null;
  overdue: boolean;
  href: string;
}

type TodoEntry = Pick<BookEntry, "id" | "number" | "serial" | "manufacturer" | "model" | "transfer_id" | "ticket_id" | "item_id" | "disposed_on">;

export interface TodoInput {
  storeId: string;
  today: string;
  tz: string;
  open: number[];
  /** Local date the store started its electronic book; earlier firearms are brought forward. */
  startedOn: string | null;
  transfers: Pick<Transfer, "id" | "number" | "status" | "customer_name" | "item_description" | "arrived_at" | "completed_at">[];
  tickets: Pick<WorkTicket, "id" | "number" | "status" | "customer_name" | "item_description" | "is_firearm" | "received_at" | "closed_at">[];
  items: Pick<InventoryItem, "id" | "name" | "serial" | "kind" | "quantity" | "received_on" | "archived" | "updated_at">[];
  /** Lines on hand, plus recent lines tied to an order, ticket or item. */
  entries: TodoEntry[];
}

const shortDay = (day: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${day}T00:00:00Z`));

/** Firearms the store has that aren't in the book yet, and lines whose firearm has gone, with deadlines. */
export function bookTodos(x: TodoInput): BookTodo[] {
  const s = x.storeId;
  const day = (iso: string) => localDate(x.tz, new Date(iso));
  const before = (d: string) => !!x.startedOn && d < x.startedOn;
  const out: BookTodo[] = [];
  const add = (t: Omit<BookTodo, "overdue">) => out.push({ ...t, overdue: t.due !== null && t.due < x.today });
  const linked = (key: "transfer_id" | "ticket_id", id: string) => x.entries.filter((e) => e[key] === id);
  const lineName = (e: TodoEntry) => `line ${e.number}, ${e.manufacturer} ${e.model}, serial ${e.serial}`;
  const logHref = (k: string, id: string) => `/dashboard/book/new?store=${s}&${k}=${id}`;
  const disposeHref = (e: TodoEntry) => `/dashboard/book/${e.id}?store=${s}#dispose`;

  for (const t of x.transfers) {
    const lines = linked("transfer_id", t.id);
    const label = `Transfer #${t.number}: ${t.item_description} for ${t.customer_name}`;
    const arrived = t.arrived_at ? day(t.arrived_at) : null;
    if (lines.length === 0) {
      if ((t.status === "arrived" || t.status === "scheduled") && arrived) {
        add({
          key: `t-${t.id}`, action: "log", what: label, href: logHref("transfer", t.id),
          why: before(arrived) ? `Arrived ${shortDay(arrived)}, before your electronic book started: bring it forward` : `Arrived ${shortDay(arrived)}`,
          due: before(arrived) ? null : acquisitionDue(arrived, x.open),
        });
      } else if (t.status === "done" && t.completed_at && !before(day(t.completed_at))) {
        add({
          key: `t-${t.id}`, action: "log", what: label, href: logHref("transfer", t.id),
          why: `Picked up ${shortDay(day(t.completed_at))} but never logged: log it, then record the pickup`,
          due: acquisitionDue(arrived ?? day(t.completed_at), x.open),
        });
      } else if (t.status === "cancelled" && arrived && !before(arrived)) {
        add({
          key: `t-${t.id}`, action: "log", what: label, href: logHref("transfer", t.id),
          why: `Cancelled after it arrived ${shortDay(arrived)}: log it, then record where it went`,
          due: acquisitionDue(arrived, x.open),
        });
      }
      continue;
    }
    for (const e of lines.filter((l) => !l.disposed_on)) {
      if (t.status === "done" && t.completed_at) {
        add({
          key: `d-${e.id}`, action: "dispose", what: `${label} (${lineName(e)})`, href: disposeHref(e),
          why: `Picked up ${shortDay(day(t.completed_at))}: record who took it`, due: dispositionDue(day(t.completed_at)),
        });
      } else if (t.status === "cancelled") {
        add({
          key: `d-${e.id}`, action: "dispose", what: `${label} (${lineName(e)})`, href: disposeHref(e),
          why: "Transfer cancelled: record where the firearm went, such as back to the seller", due: null,
        });
      }
    }
  }

  for (const k of x.tickets.filter((t) => t.is_firearm)) {
    const lines = linked("ticket_id", k.id);
    const label = `Service ticket #${k.number}: ${k.item_description} for ${k.customer_name}`;
    const inDay = day(k.received_at);
    const outDay = k.closed_at ? day(k.closed_at) : null;
    const closed = k.status === "picked_up" || k.status === "cancelled";
    // A firearm kept from one business day to the next goes in the book.
    const overnight = (outDay ?? x.today) > inDay;
    if (lines.length === 0) {
      if (!overnight) continue;
      if (!closed) {
        add({
          key: `k-${k.id}`, action: "log", what: label, href: logHref("ticket", k.id),
          why: before(inDay) ? `Left with you ${shortDay(inDay)}, before your electronic book started: bring it forward` : `Left with you ${shortDay(inDay)} and kept overnight`,
          due: before(inDay) ? null : acquisitionDue(inDay, x.open),
        });
      } else if (outDay && !before(outDay)) {
        add({
          key: `k-${k.id}`, action: "log", what: label, href: logHref("ticket", k.id),
          why: `Kept overnight and returned ${shortDay(outDay)} but never logged: log it, then record the return`,
          due: acquisitionDue(inDay, x.open),
        });
      }
      continue;
    }
    if (closed && outDay) {
      for (const e of lines.filter((l) => !l.disposed_on)) {
        add({
          key: `d-${e.id}`, action: "dispose", what: `${label} (${lineName(e)})`, href: disposeHref(e),
          why: `${k.status === "cancelled" ? "Ticket cancelled" : "Returned"} ${shortDay(outDay)}: record the return`,
          due: dispositionDue(outDay),
        });
      }
    }
  }

  const onHand = x.entries.filter((e) => !e.disposed_on);
  const onHandSerials = new Set(onHand.map((e) => e.serial.trim().toUpperCase()));
  for (const i of x.items.filter((i) => i.kind === "firearm")) {
    const line = onHand.find((e) => e.item_id === i.id);
    const label = `Inventory: ${i.name}${i.serial ? `, serial ${i.serial}` : ""}`;
    if (i.quantity > 0 && !i.archived && !line && !(i.serial && onHandSerials.has(i.serial.trim().toUpperCase()))) {
      add({
        key: `i-${i.id}`, action: "log", what: label, href: logHref("item", i.id),
        why: before(i.received_on) ? "In stock before your electronic book started: bring it forward" : `Received ${shortDay(i.received_on)}`,
        due: before(i.received_on) ? null : acquisitionDue(i.received_on, x.open),
      });
    }
    if (i.quantity === 0 && line) {
      add({
        key: `d-${line.id}`, action: "dispose", what: `${label} (${lineName(line)})`, href: disposeHref(line),
        why: "No longer in stock: record who it went to", due: dispositionDue(day(i.updated_at)),
      });
    }
  }

  const seen = new Set<string>();
  return out
    .filter((t) => (seen.has(t.key) ? false : (seen.add(t.key), true)))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue)
      || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.what.localeCompare(b.what));
}

// Multiple handgun sales (ATF Form 3310.4) --------------------------------------------

/** Pistols and revolvers (and derringers, and lines typed as "Handgun"), for the multiple sales report. Pistol grip firearms aren't handguns. */
export const isHandgunType = (type: string) =>
  /\b(pistol|revolver|derringer|handgun)s?\b/i.test(type) && !/pistol[\s-]*grip/i.test(type);

/** "John A. Smith", "Smith, John" and "JOHN SMITH JR." all become "john smith". */
export function personKey(name: string): string {
  let n = name.toLowerCase().replace(/[.'’]/g, "").trim();
  if (n.includes(",")) {
    const [last, ...rest] = n.split(",");
    n = `${rest.join(" ")} ${last}`;
  }
  const words = n.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !["jr", "sr", "ii", "iii", "iv"].includes(w));
  return words.length <= 1 ? words.join("") : `${words[0]} ${words[words.length - 1]}`;
}

type Sale = Pick<BookEntry, "id" | "number" | "manufacturer" | "model" | "serial" | "type" | "disposed_on" | "disposed_kind" | "disposed_to_name">;

export interface MultipleSale {
  /** The buyer's name as written on the first of the lines. */
  person: string;
  lines: Sale[];
  /** The day of the sale that made it two: Form 3310.4 is due by close of business that day. */
  due: string;
}

/**
 * Two or more handguns sold to the same unlicensed person within five consecutive business
 * days must be reported on ATF Form 3310.4 (27 CFR 478.126a). Names are matched loosely,
 * so each group is a possible match for staff to check.
 */
export function multipleHandgunSales(sales: Sale[], open: number[]): MultipleSale[] {
  const byPerson = new Map<string, Sale[]>();
  for (const s of sales) {
    if (s.disposed_kind !== "sale" || !s.disposed_on || !s.disposed_to_name || !isHandgunType(s.type)) continue;
    const k = personKey(s.disposed_to_name);
    if (k) byPerson.set(k, [...(byPerson.get(k) ?? []), s]);
  }
  const out: MultipleSale[] = [];
  for (const list of byPerson.values()) {
    list.sort((a, b) => a.disposed_on!.localeCompare(b.disposed_on!) || a.number - b.number);
    let group = [list[0]];
    const flush = () => {
      if (group.length >= 2) out.push({ person: group[0].disposed_to_name!, lines: group, due: group[1].disposed_on! });
    };
    for (const s of list.slice(1)) {
      if (businessDaysBetween(group[group.length - 1].disposed_on!, s.disposed_on!, open) <= 5) group.push(s);
      else { flush(); group = [s]; }
    }
    flush();
  }
  return out.sort((a, b) => b.due.localeCompare(a.due));
}

// Corrections --------------------------------------------------------------------------

/** Fields a correction may change, in the order they're shown. */
export const CORRECTABLE = [
  "manufacturer", "importer", "model", "serial", "type", "caliber",
  "acquired_on", "acquired_from_name", "acquired_from_address", "acquired_from_license",
  "disposed_on", "disposed_kind", "disposed_to_name", "disposed_to_address", "disposed_to_license", "disposed_4473",
  "brought_forward", "note",
] as const satisfies readonly (keyof BookEntry)[];
export type CorrectableField = (typeof CORRECTABLE)[number];

export const FIELD_LABEL: Record<CorrectableField | "disposed_entered_at" | "disposed_entered_by", string> = {
  manufacturer: "Manufacturer", importer: "Importer", model: "Model", serial: "Serial number", type: "Type",
  caliber: "Caliber or gauge", acquired_on: "Date received", acquired_from_name: "Received from",
  acquired_from_address: "Their address", acquired_from_license: "Their license number",
  disposed_on: "Date of disposition", disposed_kind: "Disposition", disposed_to_name: "Disposed to",
  disposed_to_address: "Their address", disposed_to_license: "Their license number", disposed_4473: "Form 4473 number",
  brought_forward: "Brought forward from", note: "Note",
  disposed_entered_at: "Disposition written at", disposed_entered_by: "Disposition written by",
};

const LICENSE_FIELDS = new Set<string>(["acquired_from_license", "disposed_to_license"]);

/** Trimmed, inner spaces collapsed (line breaks kept for addresses); blank is null. */
export function clean(v: FormDataEntryValue | string | null | undefined, keepLines = false): string | null {
  const s = String(v ?? "").replace(keepLines ? /[^\S\n]+/g : /\s+/g, " ").replace(/ ?\n ?/g, "\n").trim();
  return s === "" ? null : s;
}

/** Only the fields the correction form actually changes, blank sent as "". */
export function correctionChanges(e: BookEntry, form: FormData): Partial<Record<CorrectableField, string>> {
  const out: Partial<Record<CorrectableField, string>> = {};
  for (const f of CORRECTABLE) {
    if (!form.has(f)) continue;
    let v = clean(form.get(f), f.endsWith("_address"));
    if (v && LICENSE_FIELDS.has(f)) v = v.toUpperCase();
    if (v !== (e[f] ?? null)) out[f] = v ?? "";
  }
  return out;
}

/** The line as it was first written: each correction's replaced values put back, newest first. */
export function asFirstEntered<T extends BookEntry>(e: T, corrections: Pick<BookCorrection, "id" | "entry_id" | "before">[]): T {
  const out = { ...e } as Record<string, unknown>;
  for (const c of corrections.filter((c) => c.entry_id === e.id).sort((a, b) => b.id - a.id)) Object.assign(out, c.before);
  return out as T;
}

// Reading the forms ---------------------------------------------------------------------

export interface EntryFields {
  manufacturer: string;
  importer: string | null;
  model: string;
  serial: string;
  type: string;
  caliber: string;
  acquired_on: string;
  acquired_from_name: string;
  acquired_from_address: string | null;
  acquired_from_license: string | null;
  brought_forward: string | null;
  note: string | null;
}

export const LICENSE_RE = /^[0-9A-Z][0-9A-Z-]{4,39}$/;

export const ENTRY_KEYS = [
  "manufacturer", "importer", "model", "serial", "type", "caliber", "acquired_on",
  "acquired_from_name", "acquired_from_address", "acquired_from_license", "brought_forward", "note",
] as const satisfies readonly (keyof EntryFields)[];

/** A new line's fields as text, from the log form or a row of an import. */
export type EntryInput = Partial<Record<keyof EntryFields, string | null>>;

/**
 * Checks a new line. Returns the cleaned fields, or the first problem in plain words and the
 * field it's about. `carried`: it's brought forward from an earlier record, so it says where.
 */
export function checkEntry(
  x: EntryInput, today: string, carried: boolean,
): { data: EntryFields } | { error: string; field: keyof EntryFields } {
  const get = (k: keyof EntryFields) => clean(x[k], k === "acquired_from_address");
  const fail = (field: keyof EntryFields, error: string) => ({ error, field });
  const manufacturer = get("manufacturer");
  const importer = get("importer");
  const model = get("model");
  const serial = get("serial");
  const type = get("type");
  const caliber = get("caliber");
  const acquired_on = get("acquired_on") ?? "";
  const from = get("acquired_from_name");
  const address = get("acquired_from_address");
  const license = get("acquired_from_license")?.replace(/\s/g, "").toUpperCase() ?? null;
  const broughtForward = carried ? get("brought_forward") : null;
  const note = get("note");
  if (!manufacturer || manufacturer.length > 120) return fail("manufacturer", `Add the manufacturer (for a privately made firearm, write "${PMF}").`);
  if ((importer ?? "").length > 120) return fail("importer", "The importer is too long.");
  if (!model || model.length > 80) return fail("model", "Add the model. If it has none, write None.");
  if (!serial || serial.length > 60) return fail("serial", "Add the serial number exactly as it's marked. If there is none, write NSN.");
  if (!type || type.length < 2 || type.length > 40) return fail("type", "Add the type, such as Pistol, Rifle or Shotgun.");
  if (!caliber || caliber.length > 40) return fail("caliber", "Add the caliber or gauge. For a receiver or frame that takes several, write Multi.");
  if (!isDateString(acquired_on) || acquired_on < "1900-01-01") return fail("acquired_on", "Check the date received.");
  if (acquired_on > today) return fail("acquired_on", "The date received can't be in the future.");
  if (!from || from.length < 2 || from.length > 160) return fail("acquired_from_name", "Add who it came from: a person's or business's name.");
  if (!address && !license) return fail("acquired_from_address", "Add their address, or their license number if they're a licensee.");
  if (address && (address.length < 5 || address.length > 300)) return fail("acquired_from_address", "Check the address: a street, town and state.");
  if (license && !LICENSE_RE.test(license)) return fail("acquired_from_license", "Check the license number, such as 1-23-456-78-9A-12345.");
  if (carried && (!broughtForward || broughtForward.length < 2 || broughtForward.length > 200)) {
    return fail("brought_forward", "Say where it's recorded now, such as paper book page 12, line 7.");
  }
  if (note && note.length > 500) return fail("note", "Keep the note under 500 characters.");
  return {
    data: {
      manufacturer, importer, model, serial, type, caliber, acquired_on,
      acquired_from_name: from, acquired_from_address: address, acquired_from_license: license,
      brought_forward: broughtForward, note,
    },
  };
}

/** Checks a new line's form. Returns the cleaned fields, or the first problem in plain words. */
export function readEntry(form: FormData, today: string): { data: EntryFields } | { error: string } {
  const x: EntryInput = {};
  for (const k of ENTRY_KEYS) x[k] = form.has(k) ? String(form.get(k)) : null;
  const r = checkEntry(x, today, form.get("carried") === "on");
  return "error" in r ? { error: r.error } : r;
}

export interface DispositionFields {
  on: string;
  kind: DisposedKind;
  name: string;
  address: string | null;
  license: string | null;
  form4473: string | null;
}

/** Checks a disposition form. Lost or stolen: the ATF incident number goes in the address. */
export function readDisposition(
  form: FormData, today: string, acquiredOn: string, numbered4473: boolean,
): { data: DispositionFields } | { error: string } {
  const kind = String(form.get("kind") ?? "") as DisposedKind;
  if (!DISPOSED_KINDS.includes(kind)) return { error: "Pick what happened to the firearm." };
  const on = clean(form.get("disposed_on")) ?? "";
  if (!isDateString(on)) return { error: "Check the date." };
  if (on > today) return { error: "The date can't be in the future." };
  if (on < acquiredOn) return { error: "The date can't be before the firearm was received." };
  if (kind === "lost_stolen") {
    const incident = clean(form.get("incident"));
    if (!incident || incident.length > 60) return { error: "Add the ATF incident number from your theft or loss report (Form 3310.11)." };
    const police = clean(form.get("police_report"));
    return {
      data: {
        on, kind, name: "Lost or stolen", license: null, form4473: null,
        address: `ATF incident number ${incident}${police ? `; police report ${police}` : ""}`.slice(0, 300),
      },
    };
  }
  const name = clean(form.get("name"));
  const address = clean(form.get("address"), true);
  const license = clean(form.get("license"))?.replace(/\s/g, "").toUpperCase() ?? null;
  const form4473 = kind === "sale" ? clean(form.get("form4473")) : null;
  if (!name || name.length < 2 || name.length > 160) return { error: "Add who it went to." };
  if (address && (address.length < 5 || address.length > 300)) return { error: "Check the address: a street, town and state." };
  if (license && !LICENSE_RE.test(license)) return { error: "Check the license number, such as 1-23-456-78-9A-12345." };
  if (form4473 && form4473.length > 40) return { error: "Check the 4473 number." };
  if (kind === "licensee" && !license) return { error: "Add their license number." };
  if (kind === "sale" && !address && !form4473) return { error: "Add the buyer's address (or the 4473 number, if you number your 4473s)." };
  if (kind === "sale" && !address && !numbered4473) {
    return { error: "Add the buyer's address. The 4473 number alone is only for stores that number their 4473s and file them in order (Settings)." };
  }
  if ((kind === "return" || kind === "other") && !address && !license) return { error: "Add their address or license number." };
  return { data: { on, kind, name, address, license, form4473 } };
}

// Prefill from an order or ticket ----------------------------------------------------------

const MAKERS: [string, string[]][] = [
  ["Smith & Wesson", ["smith & wesson", "smith and wesson", "smith&wesson", "s&w", "s & w"]],
  ["Sig Sauer", ["sig sauer", "sig-sauer", "sig"]],
  ["Heckler & Koch", ["heckler & koch", "heckler and koch", "h&k", "hk"]],
  ["Springfield Armory", ["springfield armory", "springfield"]],
  ["Ruger", ["sturm ruger", "sturm, ruger", "ruger"]],
  ["Glock", ["glock"]],
  ["FN", ["fn herstal", "fn america", "fn"]],
  ["CZ", ["cz-usa", "cz usa", "cz"]],
  ["Palmetto State Armory", ["palmetto state armory", "psa"]],
  ["Rock Island Armory", ["rock island armory", "rock island", "ria"]],
  ["Kel-Tec", ["kel-tec", "keltec", "kel tec"]],
  ["Hi-Point", ["hi-point", "hi point", "hipoint"]],
  ["Thompson/Center", ["thompson/center", "thompson center", "t/c"]],
  ["Henry", ["henry repeating arms", "henry"]],
  ["Savage", ["savage arms", "savage"]],
  ["Mossberg", ["o.f. mossberg", "mossberg"]],
  ["Daniel Defense", ["daniel defense"]],
  ["Christensen Arms", ["christensen arms", "christensen"]],
  ["Aero Precision", ["aero precision"]],
  ["Anderson Manufacturing", ["anderson manufacturing", "anderson"]],
  ["Charter Arms", ["charter arms"]],
  ["Shadow Systems", ["shadow systems"]],
  ["Wilson Combat", ["wilson combat"]],
  ["Dan Wesson", ["dan wesson"]],
  ["Century Arms", ["century arms"]],
  ...["Kimber", "Taurus", "Remington", "Winchester", "Browning", "Beretta", "Marlin", "Colt", "Walther", "Canik",
    "Bersa", "Benelli", "Stoeger", "Tikka", "Bergara", "Diamondback", "Heritage", "SCCY", "Staccato", "Ithaca",
    "Weatherby", "Howa", "IWI", "Zastava", "Kahr", "Rossi", "Uberti", "Chiappa", "Bushmaster", "DPMS", "Armalite",
    "LWRC", "Noveske", "Sako", "Steyr", "Mauser", "Citadel", "Franklin Armory", "Radical Firearms",
  ].map((n): [string, string[]] => [n, [n.toLowerCase()]]),
];

const CALIBERS: [RegExp, string | ((m: RegExpMatchArray) => string)][] = [
  [/\b(10|12|16|20|28)\s?-?\s?(?:ga|gauge)\b/i, (m) => `${m[1]} GA`],
  [/(?:^|[\s(])\.?410(?:\s?(?:bore|ga|gauge))?\b/i, ".410 bore"],
  [/\b9\s?mm(?:\s?(?:luger|para(?:bellum)?))?\b|\b9\s?x\s?19(?:\s?mm)?\b/i, "9mm"],
  [/\b10\s?mm\b/i, "10mm"],
  [/\b5\.7\s?x\s?28\b/i, "5.7x28"],
  [/(?:^|[\s(])\.?380(?:\s?(?:acp|auto))?\b/i, ".380 ACP"],
  [/(?:^|[\s(])\.?45\s?(?:acp|auto)\b/i, ".45 ACP"],
  [/(?:^|[\s(])\.?45\s?(?:lc|long colt|colt)\b/i, ".45 Colt"],
  [/(?:^|[\s(])\.?45-70\b/i, ".45-70"],
  [/(?:^|[\s(])\.?40\s?(?:s&w|sw|cal)\b/i, ".40 S&W"],
  [/(?:^|[\s(])\.?357\s?sig\b/i, ".357 SIG"],
  [/(?:^|[\s(])\.?357(?:\s?mag(?:num)?)?\b/i, ".357 Magnum"],
  [/(?:^|[\s(])\.?38\s?(?:spl|special|spcl)\b/i, ".38 Special"],
  [/(?:^|[\s(])\.?44\s?mag(?:num)?\b/i, ".44 Magnum"],
  [/(?:^|[\s(])\.?22\s?(?:lr|long rifle)\b/i, ".22 LR"],
  [/(?:^|[\s(])\.?22\s?(?:wmr|mag(?:num)?)\b/i, ".22 WMR"],
  [/(?:^|[\s(])\.?17\s?hmr\b/i, ".17 HMR"],
  [/\b5\.56(?:\s?(?:nato|mm|x\s?45))?\b/i, "5.56 NATO"],
  [/(?:^|[\s(])\.?223(?:\s?(?:rem(?:ington)?|wylde))?\b/i, ".223 Rem"],
  [/(?:^|[\s(])\.?308(?:\s?win(?:chester)?)?\b/i, ".308 Win"],
  [/\b7\.62\s?x\s?39\b/i, "7.62x39"],
  [/\b7\.62\s?x\s?51\b/i, "7.62x51"],
  [/\b7\.62\s?x\s?54\s?r?\b/i, "7.62x54R"],
  [/\b6\.5\s?(?:mm\s?)?(?:creedmoor|cm)\b/i, "6.5 Creedmoor"],
  [/\b6\.5\s?prc\b/i, "6.5 PRC"],
  [/(?:^|[\s(])\.?300\s?(?:blk|blackout|aac)\b/i, ".300 Blackout"],
  [/(?:^|[\s(])\.?300\s?win(?:chester)?\s?mag(?:num)?\b/i, ".300 Win Mag"],
  [/(?:^|[\s(])\.?30-06\b/i, ".30-06"],
  [/(?:^|[\s(])\.?30-30\b/i, ".30-30"],
  [/(?:^|[\s(])\.?270(?:\s?win(?:chester)?)?\b/i, ".270 Win"],
  [/(?:^|[\s(])\.?243(?:\s?win(?:chester)?)?\b/i, ".243 Win"],
  [/(?:^|[\s(])\.?350\s?legend\b/i, ".350 Legend"],
  [/(?:^|[\s(])\.?450\s?bushmaster\b/i, ".450 Bushmaster"],
  [/\b7\s?mm\s?(?:rem(?:ington)?\s?)?mag(?:num)?\b/i, "7mm Rem Mag"],
  [/(?:^|[\s(])\.?32\s?acp\b/i, ".32 ACP"],
  [/(?:^|[\s(])\.?25\s?acp\b/i, ".25 ACP"],
  [/\bmulti(?:-|\s)?cal(?:iber)?\b/i, "Multi"],
];

const REVOLVERS = /\b(revolver|gp100|sp101|lcrx?|redhawk|blackhawk|single[- ]six|wrangler|python|anaconda|king cobra|judge|raging bull|686|629|642|442)\b/i;
const TYPE_WORDS = /\b(pistol|handgun|revolver|rifle|carbine|shotgun|lower|receiver|used|new|nib|lnib|firearm|gun)\b/gi;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every maker's aliases as patterns, longest first (made once: a big import asks thousands of times). */
let makerPatterns: { name: string; re: RegExp }[] | null = null;

/** The usual name of a maker Caliber knows, when text starts with one ("S&W M&P9" gives "Smith & Wesson"). The longest alias wins. */
export function knownMaker(text: string): string | null {
  const t = text.replace(/\s+/g, " ").trim();
  makerPatterns ??= MAKERS
    .flatMap(([name, aliases]) => aliases.map((alias) => ({ name, len: alias.length, re: new RegExp(`^${escapeRe(alias)}(?=$|[^\\p{L}\\p{N}&])`, "iu") })))
    .sort((a, b) => b.len - a.len);
  return makerPatterns.find((p) => p.re.test(t))?.name ?? null;
}

const COMPANY_WORDS = /\b(inc|incorporated|llc|l l c|co|corp|corporation|company|ltd|limited|gmbh|s p a|spa|sa|ag|mfg|manufacturing|industries|international|intl|usa|us|america|of america|arms|firearms|armory|group|holdings)\b/g;

/**
 * A maker's name boiled down so different spellings of one maker match: "S&W" and
 * "Smith & Wesson Inc." both give "smith & wesson"; "Colt's Manufacturing" gives "colt".
 */
const makerKeys = new Map<string, string>();

export function makerKey(name: string): string {
  const cached = makerKeys.get(name);
  if (cached !== undefined) return cached;
  const known = knownMaker(name);
  const k = known ? known.toLowerCase()
    : name.toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9& ]+/g, " ").replace(COMPANY_WORDS, " ").replace(/\s+/g, " ").trim() || name.trim().toLowerCase();
  if (makerKeys.size > 20_000) makerKeys.clear();
  makerKeys.set(name, k);
  return k;
}

/** Two makers' names are the same maker: equal once boiled down, or one is the other plus more words. */
export function sameMaker(a: string, b: string): boolean {
  const x = makerKey(a), y = makerKey(b);
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

export interface Prefill {
  manufacturer: string;
  model: string;
  caliber: string;
  type: string;
}

/** Best guess at maker, model, caliber and type from a free-text description like "Glock 19 Gen5 9mm". */
export function parseDescription(desc: string, firearmType?: "handgun" | "long_gun" | null): Prefill {
  let rest = desc.replace(/\s+/g, " ").trim();
  let manufacturer = "";
  let best: { at: number; len: number; name: string } | null = null;
  for (const [name, aliases] of MAKERS) {
    for (const alias of aliases) {
      const m = new RegExp(`(^|[^\\p{L}\\p{N}&])${escapeRe(alias)}(?=$|[^\\p{L}\\p{N}&])`, "iu").exec(rest);
      if (!m) continue;
      const at = m.index + m[1].length;
      if (!best || at < best.at || (at === best.at && alias.length > best.len)) best = { at, len: alias.length, name };
    }
  }
  if (best) {
    manufacturer = best.name;
    rest = `${rest.slice(0, best.at)} ${rest.slice(best.at + best.len)}`;
  }

  let caliber = "";
  for (const [re, out] of CALIBERS) {
    const m = re.exec(rest);
    if (!m) continue;
    caliber = typeof out === "string" ? out : out(m);
    rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
    break;
  }

  const type = REVOLVERS.test(desc) ? "Revolver"
    : /\bshotgun\b/i.test(desc) || /GA$|bore$/.test(caliber) ? "Shotgun"
    : /\b(lower|receiver)\b/i.test(desc) ? "Receiver"
    : /\bframe\b/i.test(desc) ? "Frame"
    : /\b(rifle|carbine)\b/i.test(desc) ? "Rifle"
    : /\b(pistol|handgun)\b/i.test(desc) || firearmType === "handgun" ? "Pistol"
    : firearmType === "long_gun" ? "Rifle" : "";

  rest = rest.replace(TYPE_WORDS, " ").replace(/\s+/g, " ").replace(/^[\s,;:/|()-]+|[\s,;:/|(-]+$/g, "").trim();
  if (!manufacturer) {
    const [first, ...more] = rest.split(" ");
    manufacturer = first ?? "";
    rest = more.join(" ");
  }
  return { manufacturer: manufacturer.slice(0, 120), model: rest.slice(0, 80), caliber, type };
}

// Printing, downloading and searching -------------------------------------------------------

/** "Name / address or license" as the book prints it, one part per line. */
export function receivedFrom(e: Pick<BookEntry, "acquired_from_name" | "acquired_from_address" | "acquired_from_license">): string[] {
  return [e.acquired_from_name, e.acquired_from_address, e.acquired_from_license && `License ${e.acquired_from_license}`]
    .filter((v): v is string => !!v);
}

/** The disposition's "address, license number or 4473 number" column. */
export function disposedToDetail(e: Pick<BookEntry, "disposed_to_address" | "disposed_to_license" | "disposed_4473">): string[] {
  return [e.disposed_to_address, e.disposed_to_license && `License ${e.disposed_to_license}`, e.disposed_4473 && `Form 4473 #${e.disposed_4473}`]
    .filter((v): v is string => !!v);
}

const stamp = (iso: string | null, tz: string) => (iso
  ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(iso)).replace(",", "")
  : "");

export const BOOK_CSV_HEADER = [
  "Line", "Manufacturer", "Importer", "Model", "Serial number", "Type", "Caliber or gauge",
  "Date received", "Received from", "Received from address", "Received from license number",
  "Date of disposition", "Disposition", "Disposed to", "Disposed to address", "Disposed to license number",
  "Form 4473 number", "Brought forward from", "Note", "Written at", "Disposition written at", "Corrected",
];

export function bookCsvRow(e: BookEntry, tz: string, corrected: boolean): unknown[] {
  return [
    e.number, e.manufacturer, e.importer, e.model, e.serial, e.type, e.caliber,
    e.acquired_on, e.acquired_from_name, e.acquired_from_address, e.acquired_from_license,
    e.disposed_on, e.disposed_kind ? DISPOSED_KIND_SHORT[e.disposed_kind] : "", e.disposed_to_name, e.disposed_to_address,
    e.disposed_to_license, e.disposed_4473, e.brought_forward, e.note,
    stamp(e.entered_at, tz), stamp(e.disposed_entered_at, tz), corrected ? "Yes" : "",
  ];
}

export const CORRECTIONS_CSV_HEADER = ["Line", "Corrected at", "Corrected by", "Reason", "Field", "Was", "Now"];

/** One row per changed field. */
export function correctionCsvRows(c: BookCorrection, line: number, tz: string, who: string): unknown[][] {
  return Object.keys(c.after).map((f) => [
    line, stamp(c.at, tz), who, c.reason, FIELD_LABEL[f as CorrectableField] ?? f,
    c.before[f] == null ? "" : String(c.before[f]), c.after[f] == null ? "" : String(c.after[f]),
  ]);
}

/**
 * A search term that's safe inside a PostgREST or() filter: letters, numbers, spaces and
 * . - / & ' only. Commas, parentheses, quotes and wildcards would change the filter.
 */
export function safeSearch(q: string): string {
  return q.replace(/[^\p{L}\p{N} .\-/&']/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** The or() filter that finds a term in a line: serial, maker, model, names, 4473 number, or line number. */
export function searchFilter(q: string): string | null {
  const t = safeSearch(q);
  if (!t) return null;
  const cols = ["serial", "manufacturer", "importer", "model", "acquired_from_name", "disposed_to_name", "disposed_4473"];
  return [...cols.map((c) => `${c}.ilike.*${t}*`), ...(/^\d{1,9}$/.test(t) ? [`number.eq.${t}`] : [])].join(",");
}
