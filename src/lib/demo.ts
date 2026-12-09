/**
 * Sample data for demo stores: transfers, service tickets and stock with weeks of history,
 * all made up. Customers have 555-01xx phone numbers (set aside for fiction) and
 * example.com email addresses, and serial numbers start with DEMO. Dates are counted back
 * from `now` in the store's time zone, so a refill always looks current.
 * Pure (no database calls), so tests/demo.test.ts can check it.
 */
import { addDays, localDate } from "@/lib/dates";
import { upcomingSlots, zonedToUtc } from "@/lib/slots";
import { smsConsentText, staffConsentText } from "@/lib/consent";
import { BLOCKED_WORDS, type NoticeTemplate } from "@/lib/notify/templates";
import type { Checklist, ItemKind, MoveReason, NicsResult, TicketCategory, TicketStatus, TransferStatus } from "@/lib/types";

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

export interface DemoPlan {
  transfers: { row: DemoTransfer; notices: DemoNotice[] }[];
  tickets: { row: DemoTicket; notices: DemoNotice[]; notes: { body: string; at: string }[] }[];
  items: { row: DemoItem; moves: DemoMove[] }[];
}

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
const SOURCES = ["GunBroker", "Brownells", "Palmetto State Armory", "Primary Arms", "Private seller", "Bud's Gun Shop", "Online auction"];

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
  let person = 0;
  const addTransfer = (o: {
    status: TransferStatus; booked: string; arrived?: string | null; completed?: string | null; pickup?: string | null;
    handgun: boolean; item: string; walkIn?: boolean; tracked?: boolean; optOut?: boolean; notes?: string;
    nics?: { result: NicsResult; contacted: string | null; transferDate?: string }; reminderAt?: string;
  }) => {
    const i = person++;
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
  };

  // Waiting on shipments: two are late, which the desk flags.
  addTransfer({ status: "expected", booked: at(0, "08:15"), handgun: true, item: HANDGUNS[1], tracked: false });
  addTransfer({ status: "expected", booked: at(1, "19:42"), handgun: false, item: LONG_GUNS[5] });
  addTransfer({ status: "expected", booked: at(3, "12:05"), handgun: true, item: HANDGUNS[8] });
  addTransfer({ status: "expected", booked: at(5, "21:10"), handgun: false, item: LONG_GUNS[2] });
  addTransfer({ status: "expected", booked: at(9, "18:30"), handgun: true, item: HANDGUNS[5], tracked: false, notes: "Seller hasn't shipped yet. Customer is following up." });
  addTransfer({ status: "expected", booked: at(11, "07:55"), handgun: false, item: LONG_GUNS[4] });
  // On the shelf.
  addTransfer({ status: "arrived", booked: at(6, "20:15"), arrived: at(0, "09:40"), handgun: true, item: HANDGUNS[2] });
  addTransfer({ status: "arrived", booked: at(8, "10:30"), arrived: at(openDay(2), "11:20"), handgun: true, item: HANDGUNS[3] });
  addTransfer({ status: "arrived", booked: at(12, "16:45"), arrived: at(openDay(4), "13:10"), handgun: false, item: LONG_GUNS[3], optOut: true });
  addTransfer({ status: "arrived", booked: at(20, "09:05"), arrived: at(openDay(13), "10:50"), handgun: true, item: HANDGUNS[4],
    reminderAt: at(openDay(5), "10:00"), notes: "Left a voicemail too. Storage fees start after 14 days." });
  const delayedOn = dayOf(openDay(2));
  addTransfer({ status: "arrived", booked: at(9, "14:20"), arrived: at(openDay(3), "15:30"), handgun: false, item: LONG_GUNS[8],
    nics: { result: "delayed", contacted: delayedOn, transferDate: addDays(delayedOn, 5) } });
  addTransfer({ status: "arrived", booked: at(10, "11:00"), arrived: at(openDay(5), "12:15"), handgun: true, item: HANDGUNS[7],
    nics: { result: "denied", contacted: dayOf(openDay(1)) }, notes: "Denied at the counter. Customer says they'll appeal." });
  // Pickups booked: the store's next open slots.
  const slots = upcomingSlots(c.pickupHours, c.timezone, c.now);
  const slot = (n: number) => (slots[Math.min(n, slots.length - 1)] ?? new Date(nowMs + (n + 1) * 86_400_000)).toISOString();
  addTransfer({ status: "scheduled", booked: at(10, "17:25"), arrived: at(openDay(3), "10:05"), pickup: slot(0), handgun: true, item: HANDGUNS[6] });
  addTransfer({ status: "scheduled", booked: at(14, "13:40"), arrived: at(openDay(6), "14:45"), pickup: slot(1), handgun: false, item: LONG_GUNS[1] });
  addTransfer({ status: "scheduled", booked: at(7, "08:50"), arrived: at(openDay(2), "16:00"), pickup: slot(3), handgun: true, item: HANDGUNS[0], walkIn: true });
  // Picked up over the last 12 weeks, for the reports.
  const doneDays = [2, 4, 5, 8, 10, 12, 15, 17, 19, 22, 25, 27, 31, 34, 36, 40, 45, 48, 52, 57, 63, 68, 74, 80];
  doneDays.forEach((d, k) => {
    const doneAgo = openDay(d);
    const arrivedAgo = openDay(doneAgo + 1 + ((k * 3) % 6));
    const bookedAgo = arrivedAgo + 3 + ((k * 5) % 7);
    const handgun = k % 3 !== 2;
    const completed = at(doneAgo, pick(["10:20", "11:05", "12:40", "15:10", "16:35", "17:20"]));
    const permit = k % 8 === 5;
    addTransfer({
      status: "done", booked: at(bookedAgo, shopTime()), arrived: at(arrivedAgo, shopTime()), completed,
      pickup: later(completed, -10), handgun, item: handgun ? HANDGUNS[(k + 9) % HANDGUNS.length] : LONG_GUNS[(k + 6) % LONG_GUNS.length],
      walkIn: k % 7 === 4,
      nics: permit ? { result: "permit", contacted: null } : { result: "proceed", contacted: localDay(completed) },
    });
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
  gun("Walther PDP Compact", "Walther", "PDP Compact", "9mm", false, 52500, 62999, 28, 16);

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

  return { transfers, tickets, items };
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
