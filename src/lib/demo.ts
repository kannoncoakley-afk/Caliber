/**
 * Sample data for demo stores: transfers, service tickets, stock with weeks of history and
 * the bound book that goes with them, all made up. Customers have 555-01xx phone numbers
 * (set aside for fiction), example.com email addresses and Anytown addresses; dealers have
 * license numbers that can't be real (region 0); serial numbers start with DEMO. Dates are
 * counted back from `now` in the store's time zone, so a refill always looks current.
 * Pure (no database calls), so tests/demo.test.ts can check it.
 */
import { addDays, daysBetween, localDate } from "@/lib/dates";
import { acquisitionDue, openWeekdays } from "@/lib/book";
import { upcomingSlots, zonedToUtc } from "@/lib/slots";
import { smsConsentText, staffConsentText } from "@/lib/consent";
import { BLOCKED_WORDS, type NoticeTemplate } from "@/lib/notify/templates";
import type { Checklist, DisposedKind, ItemKind, MoveReason, NicsResult, TicketCategory, TicketStatus, TransferStatus } from "@/lib/types";

export const DEMO_DEFAULT_NAME = "Demo Store";

/** The name a demo store uses in its texts: its name without firearm words. */
export function demoNoticeName(name: string): string {
  const blocked = new RegExp(`\\b(${BLOCKED_WORDS.join("|")})s?\\b`, "gi");
  const cleaned = name.replace(blocked, " ").replace(/[^\p{L}\p{N}&'. -]/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:&|and)\s+)+|(?:\s+(?:&|and))+$/gi, "").trim().slice(0, 40).trim();
  return cleaned.length >= 2 ? cleaned : DEMO_DEFAULT_NAME;
}

export interface DemoContext {
  now: Date;
  timezone: string;
  noticeName: string;
  pickupHours: Record<string, string[]>;
  feeCents: number;
  /** The signed-in owner: sample tickets are assigned to them and their notes are theirs. */
  ownerId: string;
}

export interface DemoNotice { template: NoticeTemplate; channel: "sms" | "email"; at: string }

interface Consent {
  sms_consent: boolean;
  sms_consent_at: string | null;
  sms_consent_source: "booking_page" | "staff" | null;
  sms_consent_text: string | null;
  sms_opted_out_at: string | null;
}

export interface DemoTransfer extends Consent {
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  firearm_type: "handgun" | "long_gun";
  item_description: string;
  source: string | null;
  tracking: string | null;
  status: TransferStatus;
  pickup_at: string | null;
  booked_at: string;
  arrived_at: string | null;
  completed_at: string | null;
  fee_cents: number;
  fee_paid: boolean;
  checklist: Checklist;
  notes: string | null;
  nics_result: NicsResult | null;
  nics_contacted_on: string | null;
  nics_transfer_date: string | null;
}

export interface DemoTicket extends Consent {
  category: TicketCategory;
  status: TicketStatus;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  item_description: string;
  serial: string | null;
  is_firearm: boolean;
  work_requested: string;
  work_done: string | null;
  assigned_to: string;
  promised_on: string | null;
  estimate_cents: number | null;
  final_cents: number | null;
  paid: boolean;
  logged_in_book: boolean;
  returned_to_owner_checked: boolean;
  received_at: string;
  ready_at: string | null;
  closed_at: string | null;
}

export interface DemoItem {
  kind: ItemKind;
  name: string;
  brand: string | null;
  model: string | null;
  sku: string;
  upc: string | null;
  caliber: string | null;
  serial: string | null;
  condition: "new" | "used";
  location: string | null;
  cost_cents: number;
  price_cents: number;
  quantity: 0;
  reorder_point: number | null;
  received_on: string;
}

export interface DemoMove { delta: number; reason: MoveReason; at: string; note: string | null; unit_cost_cents: number | null }

/** A bound book line, tied to a sample order or ticket (by its customer's phone number) or a stock item (by SKU). */
export interface DemoBookLine {
  transfer: string | null;
  ticket: string | null;
  item: string | null;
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
  entered_at: string;
  disposed_on: string | null;
  disposed_kind: DisposedKind | null;
  disposed_to_name: string | null;
  disposed_to_address: string | null;
  disposed_to_license: string | null;
  disposed_4473: string | null;
  disposed_entered_at: string | null;
}

export interface DemoPlan {
  transfers: { row: DemoTransfer; notices: DemoNotice[] }[];
  tickets: { row: DemoTicket; notices: DemoNotice[]; notes: { body: string; at: string }[] }[];
  items: { row: DemoItem; moves: DemoMove[] }[];
  /** In the order the lines were written, which is the order they're numbered in. */
  book: DemoBookLine[];
  /** A line written with a misread serial, then corrected, to show how corrections look. */
  correction: { serial: string; to: string; reason: string } | null;
}

/** How many days before `now` a demo store's electronic book started (update 0006 sets the same). */
export const DEMO_BOOK_STARTED_DAYS_AGO = 120;

// Made-up customers. Phone numbers are 555-0101 and up; 555-0100 is the demo store's.
const PEOPLE = [
  "Dana Ruiz", "Tyler Brooks", "Amanda Kline", "Luis Ortega", "Jessica Moore", "Nate Hollis", "Rachel Dunn",
  "Cody Weber", "Megan Price", "Travis Lund", "Sarah Becker", "Jake Morrow", "Erin Fitzgerald", "Derek Olson",
  "Hannah Kemp", "Ryan Novak", "Laura Hines", "Ben Carver", "Emily Strand", "Paul Meyer", "Andrea Voss",
  "Matt Larsen", "Greg Sutter", "Katie Wendt", "Sam Ostrander", "Eric Dahl", "Steve Albers", "Jenna Pruitt",
  "Owen Pratt", "Lisa Brandt", "Gary Holm", "Tina Marsh", "Dale Vick", "Joe Kessler", "Amy Lindgren",
  "Ray Ostby", "Carl Weiss", "Beth Sorensen", "Drew Haskins", "Kim Ahlers", "Luke Fenn", "Maria Soto",
  "Pete Gunderson", "Wade Ricker", "Holly Brandvold", "Jon Tisdale", "Nora Felt", "Rob Kaminski", "Tess Olander",
  "Mitch Harlan", "Gina Rasmussen", "Neil Bratton", "Shawn Pickett", "Ruth Engstrom", "Clay Mortensen", "Dawn Kuehl",
  "Vince Halvorson", "Abby Steffen",
];

const phoneOf = (i: number) => `+151555501${String(i + 1).padStart(2, "0")}`;
const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, "").replace(/ /g, ".")}@example.com`;

const HANDGUNS = [
  "Glock 19 Gen 5", "Sig Sauer P365 XL", "Smith & Wesson M&P Shield Plus", "Springfield Hellcat Pro", "Ruger LCP Max",
  "CZ P-10 C", "Walther PDP Compact", "Taurus GX4", "Glock 43X MOS", "Ruger GP100 .357", "Kimber Micro 9",
  "Beretta APX A1", "HK VP9", "Canik TP9SF", "S&W Model 686",
];
const LONG_GUNS = [
  "Ruger 10/22 Carbine", "Remington 870 Express", "Mossberg 590A1", "Tikka T3x Lite 6.5 Creedmoor", "Henry Big Boy .357",
  "Ruger American Ranch .300 BLK", "Savage 110 Hunter .308", "Browning BPS 12 ga", "Beretta A300 Outlander",
  "Marlin 336 .30-30", "Benelli M2 Field", "Bergara B-14 Ridge",
];
/** Made-up dealers that ship to the demo store. Region 0 license numbers don't exist. */
const DEALERS = [
  { name: "Sample Arms Distributing", license: "0-00-000-00-0A-00001" },
  { name: "Example Sporting Goods", license: "0-00-000-00-0A-00002" },
  { name: "Demo Outfitters", license: "0-00-000-00-0A-00003" },
  { name: "Prairie Sample Supply", license: "0-00-000-00-0A-00004" },
  { name: "Sample Auction Co.", license: "0-00-000-00-0A-00005" },
];
const SOURCES = [DEALERS[0].name, DEALERS[1].name, DEALERS[2].name, DEALERS[3].name, "Private seller", DEALERS[4].name, DEALERS[1].name];
/** Made-up people who sold firearms to the store or shipped them in. */
const SELLERS = ["Arlo Benson", "Mavis Quade", "Wendell Pike", "Opal Strickland", "Rex Halloran", "Ida Lowell"];
const STREETS = ["Maple St", "Oak Ave", "Elm St", "Pine Rd", "Cedar Ln", "Walnut St", "Hickory Dr", "Birch Ave", "Willow Rd", "Ash St", "Prairie Ln"];
/** A made-up address in a made-up town (no real ZIP code is 50000). */
const addressOf = (i: number) => `${100 + ((i * 37) % 900)} ${STREETS[i % STREETS.length]}, Anytown, IA 50000`;

/** How each sample firearm is written in the bound book. */
const BOOK_INFO: Record<string, { maker: string; importer?: string; model: string; type: string; caliber: string }> = {
  "Glock 19 Gen 5": { maker: "Glock", model: "19 Gen 5", type: "Pistol", caliber: "9mm" },
  "Sig Sauer P365 XL": { maker: "Sig Sauer", model: "P365 XL", type: "Pistol", caliber: "9mm" },
  "Smith & Wesson M&P Shield Plus": { maker: "Smith & Wesson", model: "M&P Shield Plus", type: "Pistol", caliber: "9mm" },
  "Springfield Hellcat Pro": { maker: "HS Produkt", importer: "Springfield Armory", model: "Hellcat Pro", type: "Pistol", caliber: "9mm" },
  "Ruger LCP Max": { maker: "Ruger", model: "LCP Max", type: "Pistol", caliber: ".380 ACP" },
  "CZ P-10 C": { maker: "CZ", importer: "CZ-USA", model: "P-10 C", type: "Pistol", caliber: "9mm" },
  "Walther PDP Compact": { maker: "Walther", importer: "Walther Arms", model: "PDP Compact", type: "Pistol", caliber: "9mm" },
  "Taurus GX4": { maker: "Taurus", model: "GX4", type: "Pistol", caliber: "9mm" },
  "Glock 43X MOS": { maker: "Glock", model: "43X MOS", type: "Pistol", caliber: "9mm" },
  "Ruger GP100 .357": { maker: "Ruger", model: "GP100", type: "Revolver", caliber: ".357 Magnum" },
  "Kimber Micro 9": { maker: "Kimber", model: "Micro 9", type: "Pistol", caliber: "9mm" },
  "Beretta APX A1": { maker: "Beretta", importer: "Beretta USA", model: "APX A1", type: "Pistol", caliber: "9mm" },
  "HK VP9": { maker: "Heckler & Koch", importer: "Heckler & Koch Inc.", model: "VP9", type: "Pistol", caliber: "9mm" },
  "Canik TP9SF": { maker: "Canik", importer: "Century Arms", model: "TP9SF", type: "Pistol", caliber: "9mm" },
  "S&W Model 686": { maker: "Smith & Wesson", model: "686", type: "Revolver", caliber: ".357 Magnum" },
  "Ruger 10/22 Carbine": { maker: "Ruger", model: "10/22 Carbine", type: "Rifle", caliber: ".22 LR" },
  "Remington 870 Express": { maker: "Remington", model: "870 Express", type: "Shotgun", caliber: "12 GA" },
  "Mossberg 590A1": { maker: "Mossberg", model: "590A1", type: "Shotgun", caliber: "12 GA" },
  "Tikka T3x Lite 6.5 Creedmoor": { maker: "Tikka", importer: "Beretta USA", model: "T3x Lite", type: "Rifle", caliber: "6.5 Creedmoor" },
  "Henry Big Boy .357": { maker: "Henry", model: "Big Boy", type: "Rifle", caliber: ".357 Magnum" },
  "Ruger American Ranch .300 BLK": { maker: "Ruger", model: "American Ranch", type: "Rifle", caliber: ".300 Blackout" },
  "Savage 110 Hunter .308": { maker: "Savage", model: "110 Hunter", type: "Rifle", caliber: ".308 Win" },
  "Browning BPS 12 ga": { maker: "Browning", model: "BPS", type: "Shotgun", caliber: "12 GA" },
  "Beretta A300 Outlander": { maker: "Beretta", importer: "Beretta USA", model: "A300 Outlander", type: "Shotgun", caliber: "12 GA" },
  "Marlin 336 .30-30": { maker: "Marlin", model: "336", type: "Rifle", caliber: ".30-30" },
  "Benelli M2 Field": { maker: "Benelli", importer: "Benelli USA", model: "M2 Field", type: "Shotgun", caliber: "12 GA" },
  "Bergara B-14 Ridge": { maker: "Bergara", model: "B-14 Ridge", type: "Rifle", caliber: "6.5 Creedmoor" },
  // Service tickets and stock.
  "Benelli M2 Field 12 ga": { maker: "Benelli", importer: "Benelli USA", model: "M2 Field", type: "Shotgun", caliber: "12 GA" },
  "Savage Axis .270": { maker: "Savage", model: "Axis", type: "Rifle", caliber: ".270 Win" },
  "Sig Sauer P365": { maker: "Sig Sauer", model: "P365", type: "Pistol", caliber: "9mm" },
  "Remington 870 Express (used)": { maker: "Remington", model: "870 Express", type: "Shotgun", caliber: "12 GA" },
  "Smith & Wesson M&P15 Sport III": { maker: "Smith & Wesson", model: "M&P15 Sport III", type: "Rifle", caliber: "5.56 NATO" },
  "Henry Classic Lever Action .22": { maker: "Henry", model: "H001", type: "Rifle", caliber: ".22 LR" },
};

/** Small seeded random numbers, so the same day gives the same sample data. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NO_CHECKS: Checklist = { id_checked: false, form_4473_done: false, background_proceed: false };
const ALL_CHECKS: Checklist = { id_checked: true, form_4473_done: true, background_proceed: true };

export function demoData(c: DemoContext): DemoPlan {
  const rnd = random(20261209);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const nowMs = c.now.getTime();
  const today = localDate(c.timezone, c.now);
  const dayOf = (daysAgo: number) => addDays(today, -daysAgo);
  const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
  /** A local wall-clock time `daysAgo` days back, never later than a minute ago. */
  const at = (daysAgo: number, hm: string) => {
    const [y, m, d] = dayOf(daysAgo).split("-").map(Number);
    const [hh, mm] = hm.split(":").map(Number);
    return new Date(Math.min(zonedToUtc(y, m, d, hh, mm, c.timezone).getTime(), nowMs - 60_000)).toISOString();
  };
  const later = (iso: string, minutes: number) => new Date(Math.min(Date.parse(iso) + minutes * 60_000, nowMs - 30_000)).toISOString();
  const localDay = (iso: string) => localDate(c.timezone, new Date(iso));
  const shopTime = () => `${int(10, 17)}:${String(int(0, 59)).padStart(2, "0")}`;
  /** Days back for a shop day: Sundays move to Saturday (the default hours close Sundays). */
  const openDay = (daysAgo: number) => (weekday(dayOf(daysAgo)) === 0 ? daysAgo + 1 : daysAgo);

  const consent = (i: number, at0: string, via: "booking_page" | "staff", optedOutAt: string | null = null): Consent =>
    i % 5 === 3 && !optedOutAt ? { sms_consent: false, sms_consent_at: null, sms_consent_source: null, sms_consent_text: null, sms_opted_out_at: null }
    : { sms_consent: true, sms_consent_at: at0, sms_consent_source: via,
        sms_consent_text: via === "staff" ? staffConsentText(c.noticeName) : smsConsentText(c.noticeName), sms_opted_out_at: optedOutAt };
  // Everyone can be reached: no text opt-in means there's an email.
  const emailFor = (i: number) => (i % 5 === 3 || i % 3 !== 1 ? emailOf(PEOPLE[i]) : null);
  const channels = (row: Consent & { customer_email: string | null }, when: string): ("sms" | "email")[] => [
    ...(row.sms_consent && (!row.sms_opted_out_at || row.sms_opted_out_at > when) ? ["sms" as const] : []),
    ...(row.customer_email ? ["email" as const] : []),
  ];
  const tracking = () => pick([
    () => `1Z${Array.from({ length: 16 }, () => "0123456789ABCDEFGHJKLMNPRSTVWXYZ"[int(0, 31)]).join("")}`,
    () => Array.from({ length: 12 }, () => int(0, 9)).join(""),
    () => `9400${Array.from({ length: 18 }, () => int(0, 9)).join("")}`,
  ])();

  // Transfers ------------------------------------------------------------------------
  const transfers: DemoPlan["transfers"] = [];
  const bookAs = new Map<string, "log" | "skip" | "late" | "misread">();
  let person = 0;
  const addTransfer = (o: {
    status: TransferStatus; booked: string; arrived?: string | null; completed?: string | null; pickup?: string | null;
    handgun: boolean; item: string; walkIn?: boolean; tracked?: boolean; optOut?: boolean; notes?: string;
    nics?: { result: NicsResult; contacted: string | null; transferDate?: string }; reminderAt?: string;
    /** In the bound book: written on time (the default), never written, written late, or written with a misread serial. */
    book?: "log" | "skip" | "late" | "misread";
  }) => {
    const i = person++;
    bookAs.set(phoneOf(i), o.book ?? "log");
    const name = PEOPLE[i];
    const booked = o.walkIn && o.arrived ? o.arrived : o.booked;
    const c0 = consent(i, booked, o.walkIn ? "staff" : "booking_page", o.optOut ? later(o.arrived ?? booked, 60 * 30) : null);
    const row: DemoTransfer = {
      customer_name: name, customer_phone: phoneOf(i), customer_email: emailFor(i),
      firearm_type: o.handgun ? "handgun" : "long_gun", item_description: o.item,
      source: o.walkIn ? "Walk-in" : SOURCES[i % SOURCES.length],
      tracking: o.walkIn || o.tracked === false ? null : tracking(),
      status: o.status, pickup_at: o.pickup ?? null, booked_at: booked, arrived_at: o.arrived ?? null,
      completed_at: o.completed ?? null, fee_cents: c.feeCents, fee_paid: o.status === "done",
      checklist: o.status === "done" ? ALL_CHECKS : NO_CHECKS, notes: o.notes ?? null,
      nics_result: o.nics?.result ?? null, nics_contacted_on: o.nics?.contacted ?? null, nics_transfer_date: o.nics?.transferDate ?? null,
      ...c0,
    };
    const notices: DemoNotice[] = [];
    const say = (template: NoticeTemplate, when: string) => { for (const ch of channels(row, when)) notices.push({ template, channel: ch, at: when }); };
    if (!o.walkIn) say("booked", later(booked, 1));
    if (o.arrived && o.status !== "cancelled") say("arrived", later(o.arrived, 2));
    if (o.reminderAt) say("reminder", o.reminderAt);
    if (o.status === "scheduled" || (o.status === "done" && o.pickup)) say("scheduled", later(o.arrived!, 180));
    if (o.status === "done") say("completed", later(o.completed!, 1));
    transfers.push({ row, notices });
    return i;
  };

  // Waiting on shipments: two are late, which the desk flags.
  addTransfer({ status: "expected", booked: at(0, "08:15"), handgun: true, item: HANDGUNS[1], tracked: false });
  addTransfer({ status: "expected", booked: at(1, "19:42"), handgun: false, item: LONG_GUNS[5] });
  addTransfer({ status: "expected", booked: at(3, "12:05"), handgun: true, item: HANDGUNS[8] });
  addTransfer({ status: "expected", booked: at(5, "21:10"), handgun: false, item: LONG_GUNS[2] });
  addTransfer({ status: "expected", booked: at(9, "18:30"), handgun: true, item: HANDGUNS[5], tracked: false, notes: "Seller hasn't shipped yet. Customer is following up." });
  addTransfer({ status: "expected", booked: at(11, "07:55"), handgun: false, item: LONG_GUNS[4] });
  // On the shelf.
  // Arrived this morning: due in the bound book by the next business day, so not written yet.
  addTransfer({ status: "arrived", booked: at(6, "20:15"), arrived: at(0, "09:40"), handgun: true, item: HANDGUNS[2], book: "skip" });
  addTransfer({ status: "arrived", booked: at(8, "10:30"), arrived: at(openDay(2), "11:20"), handgun: true, item: HANDGUNS[3] });
  // Never written in the bound book (overdue), and one written late: what Caliber flags.
  addTransfer({ status: "arrived", booked: at(12, "16:45"), arrived: at(openDay(4), "13:10"), handgun: false, item: LONG_GUNS[3], optOut: true, book: "skip" });
  addTransfer({ status: "arrived", booked: at(20, "09:05"), arrived: at(openDay(13), "10:50"), handgun: true, item: HANDGUNS[4], book: "late",
    reminderAt: at(openDay(5), "10:00"), notes: "Left a voicemail too. Storage fees start after 14 days." });
  const delayedOn = dayOf(openDay(2));
  addTransfer({ status: "arrived", booked: at(9, "14:20"), arrived: at(openDay(3), "15:30"), handgun: false, item: LONG_GUNS[8],
    nics: { result: "delayed", contacted: delayedOn, transferDate: addDays(delayedOn, 5) } });
  addTransfer({ status: "arrived", booked: at(10, "11:00"), arrived: at(openDay(5), "12:15"), handgun: true, item: HANDGUNS[7],
    nics: { result: "denied", contacted: dayOf(openDay(1)) }, notes: "Denied at the counter. Customer says they'll appeal." });
  // Pickups booked: the store's next open slots.
  const slots = upcomingSlots(c.pickupHours, c.timezone, c.now);
  const slot = (n: number) => (slots[Math.min(n, slots.length - 1)] ?? new Date(nowMs + (n + 1) * 86_400_000)).toISOString();
  addTransfer({ status: "scheduled", booked: at(10, "17:25"), arrived: at(openDay(3), "10:05"), pickup: slot(0), handgun: true, item: HANDGUNS[6], book: "misread" });
  addTransfer({ status: "scheduled", booked: at(14, "13:40"), arrived: at(openDay(6), "14:45"), pickup: slot(1), handgun: false, item: LONG_GUNS[1] });
  addTransfer({ status: "scheduled", booked: at(7, "08:50"), arrived: at(openDay(2), "16:00"), pickup: slot(3), handgun: true, item: HANDGUNS[0], walkIn: true });
  // Picked up over the last 12 weeks, for the reports.
  const doneDays = [2, 4, 5, 8, 10, 12, 15, 17, 19, 22, 25, 27, 31, 34, 36, 40, 45, 48, 52, 57, 63, 68, 74, 80];
  let twoHandguns = -1; // the first pickup's customer also buys a handgun from stock that day
  doneDays.forEach((d, k) => {
    const doneAgo = openDay(d);
    const arrivedAgo = openDay(doneAgo + 1 + ((k * 3) % 6));
    const bookedAgo = arrivedAgo + 3 + ((k * 5) % 7);
    const handgun = k % 3 !== 2;
    const completed = at(doneAgo, pick(["10:20", "11:05", "12:40", "15:10", "16:35", "17:20"]));
    const permit = k % 8 === 5;
    const i = addTransfer({
      status: "done", booked: at(bookedAgo, shopTime()), arrived: at(arrivedAgo, shopTime()), completed,
      pickup: later(completed, -10), handgun, item: handgun ? HANDGUNS[(k + 9) % HANDGUNS.length] : LONG_GUNS[(k + 6) % LONG_GUNS.length],
      walkIn: k % 7 === 4,
      nics: permit ? { result: "permit", contacted: null } : { result: "proceed", contacted: localDay(completed) },
    });
    if (k === 0) twoHandguns = i;
  });
  addTransfer({ status: "cancelled", booked: at(26, "19:00"), handgun: true, item: HANDGUNS[13], notes: "Seller cancelled the sale and refunded the customer." });
  addTransfer({ status: "cancelled", booked: at(41, "12:30"), arrived: at(openDay(36), "11:00"), handgun: false, item: LONG_GUNS[10],
    notes: "Customer moved out of state. Returned to the seller." });
  transfers.sort((a, b) => a.row.booked_at.localeCompare(b.row.booked_at));

  // Service tickets --------------------------------------------------------------------
  const tickets: DemoPlan["tickets"] = [];
  const addTicket = (o: {
    status: TicketStatus; category: TicketCategory; item: string; firearm?: boolean; work: string; done?: string;
    received: string; ready?: string; closed?: string; promised?: number | null; estimate: number; final?: number; paid?: boolean;
    notes?: [string, string][];
  }) => {
    const i = person++;
    const firearm = o.firearm ?? true;
    const row: DemoTicket = {
      category: o.category, status: o.status, customer_name: PEOPLE[i], customer_phone: phoneOf(i), customer_email: emailFor(i),
      item_description: o.item, serial: firearm ? `DEMO-T${String(4100 + i * 37).slice(-4)}` : null, is_firearm: firearm,
      work_requested: o.work, work_done: o.done ?? null, assigned_to: c.ownerId,
      promised_on: o.promised == null ? null : addDays(localDay(o.received), o.promised),
      estimate_cents: o.estimate, final_cents: o.final ?? null, paid: o.paid ?? false,
      logged_in_book: firearm, returned_to_owner_checked: firearm && o.status === "picked_up",
      received_at: o.received, ready_at: o.ready ?? null, closed_at: o.closed ?? null,
      ...consent(i, o.received, "staff"),
    };
    const notices: DemoNotice[] = [];
    for (const ch of channels(row, o.received)) notices.push({ template: "ticket_received", channel: ch, at: later(o.received, 1) });
    if (o.ready) for (const ch of channels(row, o.ready)) notices.push({ template: "ticket_ready", channel: ch, at: later(o.ready, 1) });
    tickets.push({ row, notices, notes: (o.notes ?? []).map(([when, body]) => ({ at: when, body })) });
  };
  const r1 = at(0, "10:10");
  addTicket({ status: "open", category: "cleaning", item: "Benelli M2 Field 12 ga", work: "Deep clean after duck season. Check the bolt for rust.", received: r1, promised: 4, estimate: 4500 });
  addTicket({ status: "open", category: "install", item: "Vortex Venom red dot", firearm: false, work: "Mount on the customer's slide plate and check the screws.", received: at(1, "15:30"), promised: 2, estimate: 2500 });
  const r3 = at(openDay(3), "11:45");
  addTicket({ status: "in_progress", category: "repair", item: LONG_GUNS[1], work: "Won't eject spent shells.", received: r3, promised: 5, estimate: 8500,
    notes: [[later(r3, 60 * 24), "Extractor spring is weak. Replacing it and the extractor."]] });
  const r4 = at(openDay(7), "14:20");
  addTicket({ status: "in_progress", category: "gunsmithing", item: LONG_GUNS[0], work: "Trigger job and a full cleaning. Customer wants it back before a match.", received: r4, promised: 6, estimate: 12000,
    notes: [[later(r4, 60 * 26), "Trigger group out. Polishing the sear now."]] });
  const r5 = at(openDay(9), "10:30");
  addTicket({ status: "waiting_parts", category: "repair", item: "Savage Axis .270", work: "Bolt binds when cycling.", received: r5, promised: 14, estimate: 9500,
    notes: [[later(r5, 60 * 23), "Firing pin spring is broken. Ordered a new one from the maker, about a week out."]] });
  const r6 = at(openDay(7), "16:05");
  addTicket({ status: "ready", category: "cleaning", item: HANDGUNS[14], work: "Clean and inspect. Check the timing.", done: "Cleaned and inspected. Timing and lockup are good.",
    received: r6, ready: at(openDay(2), "13:30"), promised: 7, estimate: 4500, final: 4500 });
  const r7 = at(openDay(12), "12:00");
  addTicket({ status: "ready", category: "install", item: LONG_GUNS[3], work: "Mount the customer's scope and bore-sight it.", done: "Mounted, torqued to spec and bore-sighted at 100 yards.",
    received: r7, ready: at(openDay(5), "11:15"), promised: 7, estimate: 6000, final: 6000, paid: true });
  const history: [number, number, number, TicketCategory, string, string, string, number][] = [
    [40, 33, 31, "repair", HANDGUNS[0], "Failure to feed with hollow points.", "Polished the feed ramp and replaced the recoil spring. Test-fired 50 rounds without a problem.", 9500],
    [30, 27, 26, "cleaning", LONG_GUNS[7], "Full cleaning before hunting season.", "Cleaned and lubricated. Replaced a worn O-ring.", 5000],
    [18, 12, 10, "gunsmithing", LONG_GUNS[11], "Thread the barrel for a suppressor.", "Threaded 5/8-24 and fitted a thread protector.", 15000],
    [9, 6, 5, "install", HANDGUNS[11], "Install night sights.", "Installed and checked the zero at 15 yards.", 7500],
  ];
  for (const [rec, rdy, cls, category, item, work, done, cents] of history) {
    const received = at(openDay(rec), shopTime());
    addTicket({ status: "picked_up", category, item, work, done, received, ready: at(openDay(rdy), shopTime()), closed: at(openDay(cls), shopTime()),
      promised: rec - rdy + 1, estimate: cents, final: cents, paid: true });
  }
  tickets.sort((a, b) => a.row.received_at.localeCompare(b.row.received_at));

  // Stock --------------------------------------------------------------------------------
  const items: DemoPlan["items"] = [];
  const upc = () => `0${Array.from({ length: 11 }, () => int(0, 9)).join("")}`;
  const gun = (name: string, brand: string, model: string, caliber: string, used: boolean, cost: number, price: number, inAgo: number, soldAgo?: number) => {
    const received = at(openDay(inAgo), shopTime());
    const moves: DemoMove[] = [{ delta: 1, reason: "received", at: received, note: null, unit_cost_cents: cost }];
    if (soldAgo != null) moves.push({ delta: -1, reason: "sold", at: at(openDay(soldAgo), shopTime()), note: null, unit_cost_cents: null });
    items.push({
      row: { kind: "firearm", name, brand, model, sku: `FA-${String(items.length + 1).padStart(3, "0")}`, upc: used ? null : upc(), caliber,
        serial: `DEMO${String(10000 + items.length * 7919).slice(-5)}`, condition: used ? "used" : "new", location: "Case 1",
        cost_cents: cost, price_cents: price, quantity: 0, reorder_point: null, received_on: localDay(received) },
      moves,
    });
  };
  gun("Glock 19 Gen 5", "Glock", "19 Gen 5", "9mm", false, 46000, 54999, 20);
  gun("Sig Sauer P365", "Sig Sauer", "P365", "9mm", false, 47500, 56999, 45, 10);
  gun("Ruger 10/22 Carbine", "Ruger", "10/22", ".22 LR", false, 25500, 31999, 60);
  gun("Remington 870 Express (used)", "Remington", "870 Express", "12 ga", true, 22000, 32999, 200);
  gun("Smith & Wesson M&P15 Sport III", "Smith & Wesson", "M&P15 Sport III", "5.56 NATO", false, 58000, 69999, 35, 3);
  gun("Henry Classic Lever Action .22", "Henry", "H001", ".22 LR", false, 30000, 37999, 15);
  gun("Savage 110 Hunter .308", "Savage", "110 Hunter", ".308 Win", false, 52000, 64999, 220);
  // Sold the same day as the first pickup, to the same customer: a multiple handgun sale.
  gun("Walther PDP Compact", "Walther", "PDP Compact", "9mm", false, 52500, 62999, 28, 2);

  /** Day by day for 12 weeks: sales most shop days, restocks when stock runs low. */
  const stock = (o: {
    kind: ItemKind; name: string; brand: string; sku: string; caliber?: string; location: string; cost: number; price: number;
    start: number; reorder: number | null; restockTo: number; sellChance: number; most: number; stopRestock?: number; reason?: MoveReason;
    damaged?: { daysAgo: number; note: string };
  }) => {
    const firstAgo = 84;
    const moves: DemoMove[] = [{ delta: o.start, reason: "received", at: at(openDay(firstAgo), "09:30"), note: null, unit_cost_cents: o.cost }];
    let qty = o.start;
    for (let d = firstAgo - 1; d >= 0; d--) {
      if (weekday(dayOf(d)) === 0) continue;
      if (o.damaged && d === openDay(o.damaged.daysAgo) && qty > 0) {
        moves.push({ delta: -1, reason: "damaged", at: at(d, "17:40"), note: o.damaged.note, unit_cost_cents: o.cost });
        qty -= 1;
      }
      if (rnd() < o.sellChance && qty > 0) {
        const n = Math.min(qty, int(1, o.most));
        moves.push({ delta: -n, reason: o.reason ?? "sold", at: at(d, shopTime()), note: null, unit_cost_cents: null });
        qty -= n;
      }
      const low = o.reorder != null ? qty <= o.reorder : qty === 0;
      if (low && d > (o.stopRestock ?? 0) && rnd() < 0.5) {
        moves.push({ delta: o.restockTo - qty, reason: "received", at: at(d, "09:15"), note: "Distributor order", unit_cost_cents: o.cost });
        qty = o.restockTo;
      }
    }
    moves.sort((a, b) => a.at.localeCompare(b.at));
    items.push({
      row: { kind: o.kind, name: o.name, brand: o.brand, model: null, sku: o.sku, upc: upc(), caliber: o.caliber ?? null, serial: null,
        condition: "new", location: o.location, cost_cents: o.cost, price_cents: o.price, quantity: 0, reorder_point: o.reorder,
        received_on: localDay(moves[0].at) },
      moves,
    });
  };
  stock({ kind: "ammunition", name: "9mm 115 gr FMJ, 50 rounds", brand: "Federal", sku: "AM-9MM-115", caliber: "9mm", location: "Aisle 2", cost: 1300, price: 1999, start: 60, reorder: 20, restockTo: 60, sellChance: 0.7, most: 5, stopRestock: 12 });
  stock({ kind: "ammunition", name: "5.56 55 gr FMJ, 20 rounds", brand: "PMC", sku: "AM-556-55", caliber: "5.56 NATO", location: "Aisle 2", cost: 900, price: 1399, start: 40, reorder: 12, restockTo: 40, sellChance: 0.45, most: 4 });
  stock({ kind: "ammunition", name: ".22 LR 40 gr, 500 rounds", brand: "CCI", sku: "AM-22LR-500", caliber: ".22 LR", location: "Aisle 2", cost: 3800, price: 5499, start: 18, reorder: 6, restockTo: 18, sellChance: 0.3, most: 2 });
  stock({ kind: "ammunition", name: "12 ga #8 target load, 25 shells", brand: "Winchester", sku: "AM-12GA-8", caliber: "12 ga", location: "Aisle 3", cost: 900, price: 1299, start: 50, reorder: 15, restockTo: 50, sellChance: 0.5, most: 6 });
  stock({ kind: "ammunition", name: ".308 Win 150 gr soft point, 20 rounds", brand: "Hornady", sku: "AM-308-150", caliber: ".308 Win", location: "Aisle 3", cost: 2600, price: 3499, start: 16, reorder: 5, restockTo: 16, sellChance: 0.2, most: 2 });
  stock({ kind: "ammunition", name: ".380 ACP 95 gr FMJ, 50 rounds", brand: "Federal", sku: "AM-380-95", caliber: ".380 ACP", location: "Aisle 2", cost: 1600, price: 2399, start: 12, reorder: 4, restockTo: 12, sellChance: 0.35, most: 2, stopRestock: 40 });
  stock({ kind: "optic", name: "Vortex Crossfire II 3-9x40", brand: "Vortex", sku: "OP-CF2-39", location: "Case 2", cost: 12000, price: 16999, start: 4, reorder: 1, restockTo: 4, sellChance: 0.06, most: 1 });
  stock({ kind: "optic", name: "Holosun HS507C X2 red dot", brand: "Holosun", sku: "OP-507C", location: "Case 2", cost: 25000, price: 32999, start: 3, reorder: 1, restockTo: 3, sellChance: 0.05, most: 1 });
  stock({ kind: "part", name: "Extractor spring, pump shotgun", brand: "Wolff", sku: "PT-EXT-870", location: "Back room", cost: 600, price: 1200, start: 6, reorder: 2, restockTo: 6, sellChance: 0.04, most: 1, reason: "used_in_repair" });
  stock({ kind: "part", name: "Night sight set, Glock", brand: "Trijicon", sku: "PT-NS-GLK", location: "Back room", cost: 7000, price: 9999, start: 3, reorder: 1, restockTo: 3, sellChance: 0.04, most: 1 });
  stock({ kind: "accessory", name: "IWB holster, Glock 19", brand: "Vedder", sku: "AC-HOL-G19", location: "Wall A", cost: 4200, price: 6999, start: 8, reorder: 3, restockTo: 8, sellChance: 0.2, most: 1 });
  stock({ kind: "accessory", name: "Universal cleaning kit", brand: "Otis", sku: "AC-CLN-UNI", location: "Wall B", cost: 2200, price: 3999, start: 10, reorder: 3, restockTo: 10, sellChance: 0.15, most: 2 });
  stock({ kind: "accessory", name: "Cable gun lock", brand: "Master Lock", sku: "AC-LOCK-CBL", location: "Counter", cost: 700, price: 1499, start: 20, reorder: 5, restockTo: 20, sellChance: 0.25, most: 2 });
  stock({ kind: "accessory", name: "Electronic earmuffs", brand: "Howard Leight", sku: "AC-EAR-IMP", location: "Wall B", cost: 3300, price: 5499, start: 6, reorder: 2, restockTo: 6, sellChance: 0.12, most: 1 });
  stock({ kind: "apparel", name: "Shop hat", brand: "House brand", sku: "AP-HAT", location: "Front", cost: 900, price: 2400, start: 24, reorder: 6, restockTo: 24, sellChance: 0.12, most: 2 });
  // One damaged item, so the shrink line in the reports has something in it.
  stock({ kind: "accessory", name: "Cleaning rod, 36 in", brand: "Tipton", sku: "AC-ROD-36", location: "Wall B", cost: 1800, price: 2999, start: 6, reorder: 2, restockTo: 6, sellChance: 0.08, most: 1,
    damaged: { daysAgo: 6, note: "Bent in the back room." } });

  // Bound book ---------------------------------------------------------------------------
  // A line for every firearm the store has had: orders that arrived, firearms left for
  // service overnight, and stock. Written on time, except what Caliber is there to catch:
  // an order that arrived today (due tomorrow), one never written (overdue), one written
  // late, a misread serial put right with a correction, and a multiple handgun sale.
  const open = openWeekdays(c.pickupHours);
  const blank = {
    transfer: null, ticket: null, item: null, importer: null, brought_forward: null, note: null,
    disposed_on: null, disposed_kind: null, disposed_to_name: null, disposed_to_address: null,
    disposed_to_license: null, disposed_4473: null, disposed_entered_at: null,
  };
  const described = (what: string) => {
    const f = BOOK_INFO[what];
    return { manufacturer: f.maker, importer: f.importer ?? null, model: f.model, type: f.type, caliber: f.caliber };
  };
  const ago = (day: string) => Math.max(0, daysBetween(day, today));
  const seller = (n: number) => ({ acquired_from_name: SELLERS[n % SELLERS.length], acquired_from_address: addressOf(n + 7), acquired_from_license: null });
  let serials = 0;
  const book: DemoBookLine[] = [];
  let correction: DemoPlan["correction"] = null;

  for (const { row: t } of transfers) {
    const as = bookAs.get(t.customer_phone) ?? "log";
    if (!t.arrived_at || as === "skip") continue;
    const i = PEOPLE.indexOf(t.customer_name);
    const arrived = localDay(t.arrived_at);
    const dealer = DEALERS.find((d) => d.name === t.source);
    const from = dealer ? { acquired_from_name: dealer.name, acquired_from_address: null, acquired_from_license: dealer.license } : seller(i);
    // Late: written the business day after it was due.
    const entered = as === "late" ? at(ago(addDays(acquisitionDue(arrived, open), 1)), "16:20") : later(t.arrived_at, 25);
    const serial = `DEMO-S${4021 + 113 * serials++}`;
    const line: DemoBookLine = { ...blank, ...described(t.item_description), ...from, serial, acquired_on: arrived, transfer: t.customer_phone, entered_at: entered };
    if (t.status === "done" && t.completed_at) {
      Object.assign(line, {
        disposed_on: localDay(t.completed_at), disposed_kind: "sale", disposed_to_name: t.customer_name,
        disposed_to_address: addressOf(i), disposed_entered_at: later(t.completed_at, 2),
      });
    } else if (t.status === "cancelled") {
      const back = addDays(arrived, 2) < today ? addDays(arrived, 2) : today;
      Object.assign(line, dealer
        ? { disposed_kind: "licensee", disposed_to_name: dealer.name, disposed_to_license: dealer.license }
        : { disposed_kind: "return", disposed_to_name: from.acquired_from_name, disposed_to_address: from.acquired_from_address },
      { disposed_on: back, disposed_entered_at: at(ago(back), "15:05") });
    }
    if (as === "misread") {
      // Written with the last two digits swapped; the correction puts the real serial back.
      const swapped = serial.slice(0, -2) + serial.slice(-1) + serial.slice(-2, -1);
      line.serial = swapped !== serial ? swapped : serial.slice(0, -1) + ((Number(serial.slice(-1)) + 1) % 10);
      correction = { serial: line.serial, to: serial, reason: "Last two digits of the serial were swapped when it was written in. Checked against the firearm." };
    }
    book.push(line);
  }

  for (const { row: k } of tickets) {
    if (!k.is_firearm || !k.serial) continue;
    const inDay = localDay(k.received_at);
    const outDay = k.closed_at ? localDay(k.closed_at) : null;
    if ((outDay ?? today) <= inDay) continue; // back the same day: no line needed
    const i = PEOPLE.indexOf(k.customer_name);
    const line: DemoBookLine = {
      ...blank, ...described(k.item_description), serial: k.serial, acquired_on: inDay, ticket: k.customer_phone,
      acquired_from_name: k.customer_name, acquired_from_address: addressOf(i), acquired_from_license: null,
      entered_at: later(k.received_at, 60 * 20),
    };
    if (k.status === "picked_up" && k.closed_at) {
      Object.assign(line, {
        disposed_on: outDay, disposed_kind: "return", disposed_to_name: k.customer_name, disposed_to_address: addressOf(i),
        disposed_entered_at: later(k.closed_at, 3),
      });
    }
    book.push(line);
  }

  let buyer = person; // sample customers who bought from stock
  items.filter((x) => x.row.kind === "firearm" && x.row.serial).forEach(({ row: g, moves }, n) => {
    const received = moves[0].at;
    const sold = moves.find((m) => m.reason === "sold");
    // On hand from before the electronic book started: brought forward from the paper book.
    const carried = daysBetween(g.received_on, today) > DEMO_BOOK_STARTED_DAYS_AGO;
    const dealer = DEALERS[n % DEALERS.length];
    const line: DemoBookLine = {
      ...blank, ...described(g.name), serial: g.serial!, acquired_on: g.received_on, item: g.sku,
      ...(g.condition === "used" ? seller(n + 3) : { acquired_from_name: dealer.name, acquired_from_address: null, acquired_from_license: dealer.license }),
      entered_at: carried ? at(DEMO_BOOK_STARTED_DAYS_AGO - 1, "09:30") : later(received, 20),
      brought_forward: carried ? `Paper bound book, page ${14 + n}, line ${3 + 2 * n}` : null,
    };
    if (sold) {
      const who = g.name === "Walther PDP Compact" && twoHandguns >= 0 ? twoHandguns : buyer++;
      Object.assign(line, {
        disposed_on: localDay(sold.at), disposed_kind: "sale", disposed_to_name: PEOPLE[who], disposed_to_address: addressOf(who),
        disposed_entered_at: later(sold.at, 4),
      });
    }
    book.push(line);
  });
  book.sort((a, b) => a.entered_at.localeCompare(b.entered_at));

  return { transfers, tickets, items, book, correction };
}

/** Running stock never goes below zero, a firearm is 0 or 1, and the result is the quantity on hand. */
export function stockAfter(moves: Pick<DemoMove, "delta" | "at">[], firearm = false): number | null {
  let q = 0;
  for (const m of [...moves].sort((a, b) => a.at.localeCompare(b.at))) {
    q += m.delta;
    if (q < 0 || (firearm && q > 1)) return null;
  }
  return q;
}
