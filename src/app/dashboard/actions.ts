"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { staffContext } from "@/lib/staff";
import { normalizeTracking } from "@/lib/phone";
import { isOfferedSlot } from "@/lib/slots";
import { notify } from "@/lib/transfers";
import { noticeOutcome } from "@/lib/notify/outcome";
import { optIn, optOut, staffConsentText } from "@/lib/consent";
import { TERMS_VERSION } from "@/lib/legal";
import { formatDay, isDateString, localDate } from "@/lib/dates";
import { NICS_RESULTS, pickupCheck } from "@/lib/safety";
import { hasUpdate4, hasUpdate6, type BookEntry, type NicsResult, type Store, type Transfer } from "@/lib/types";
import { acquisitionDue, openWeekdays, readDisposition, type DispositionFields } from "@/lib/book";
import { linesFor, recordDisposition } from "@/lib/book-data";

const done = (storeId: string, msg: string, transferId?: string): never => {
  revalidatePath("/dashboard");
  redirect(`/dashboard?store=${storeId}${transferId ? `&t=${transferId}` : ""}&msg=${encodeURIComponent(msg)}`);
};

/** Back to the desk with this transfer open at the top, so the result is right there. */
const back = (ctx: { store: { id: string }; t: { id: string } }, msg: string): never => done(ctx.store.id, msg, ctx.t.id);

async function load(storeId: string, id: string) {
  const ctx = await staffContext(storeId);
  const { data: t } = await ctx.db.from("transfers").select("*").eq("id", id).eq("store_id", ctx.store.id).single<Transfer>();
  if (!t) done(ctx.store.id, "That transfer was not found.");
  return { ...ctx, t: t as Transfer };
}

type Ctx = Awaited<ReturnType<typeof load>>;

const bookOn = (store: Store) => hasUpdate6(store) && !!store.book_enabled;

/** "Log it in the bound book by Thu, Dec 10." for a firearm that just arrived. */
const bookDue = (store: Store) => bookOn(store)
  ? ` Log it in the bound book by ${formatDay(acquisitionDue(localDate(store.timezone), openWeekdays(store.pickup_hours)))}.`
  : "";

async function update(ctx: Ctx, patch: Partial<Transfer>) {
  const { data, error } = await ctx.db.from("transfers").update(patch).eq("id", ctx.t.id).select("*").single<Transfer>();
  if (error || !data) back(ctx, error?.message ?? "Update failed.");
  return data as Transfer;
}

export async function checkIn(storeId: string, form: FormData) {
  const ctx = await staffContext(storeId);
  const code = normalizeTracking(String(form.get("code") ?? ""));
  if (code.length < 4) done(ctx.store.id, "Scan or type a tracking number or order number.");
  const { data: open } = await ctx.db.from("transfers").select("*").eq("store_id", ctx.store.id).eq("status", "expected");
  const t = (open as Transfer[] | null)?.find((x) =>
    String(x.number) === code || (x.tracking && normalizeTracking(x.tracking) === code) ||
    (x.tracking && code.length >= 8 && normalizeTracking(x.tracking).endsWith(code)));
  if (!t) done(ctx.store.id, `No expected transfer matches ${code}. Check it in by hand from the list.`);
  const updated = await update({ ...ctx, t: t as Transfer }, { status: "arrived" });
  const sent = await notify(ctx.db, ctx.store, updated, "arrived");
  done(ctx.store.id, `Order #${updated.number} checked in. ${noticeOutcome(updated.customer_name, sent)}${bookDue(ctx.store)}`, updated.id);
}

export async function markArrived(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  const updated = await update(ctx, { status: "arrived" });
  const sent = await notify(ctx.db, ctx.store, updated, "arrived");
  back(ctx, `Order #${updated.number} marked arrived. ${noticeOutcome(updated.customer_name, sent)}${bookDue(ctx.store)}`);
}

export async function schedulePickup(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const slot = String(form.get("slot") ?? "");
  if (!isOfferedSlot(slot, ctx.store.pickup_hours, ctx.store.timezone)) back(ctx, "Pick one of the offered times.");
  const updated = await update(ctx, { status: "scheduled", pickup_at: slot });
  const sent = await notify(ctx.db, ctx.store, updated, "scheduled");
  back(ctx, `Pickup booked for order #${updated.number}. ${noticeOutcome(updated.customer_name, sent)}`);
}

export async function sendReminder(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  const sent = await notify(ctx.db, ctx.store, ctx.t, "reminder");
  back(ctx, `Reminder for order #${ctx.t.number}. ${noticeOutcome(ctx.t.customer_name, sent)}`);
}

/**
 * Counter checklist and pickup. After update 0004 the background check is recorded as a
 * result and dates, and the pickup rule in src/lib/safety.ts decides whether it may close
 * (the database checks the same rule again).
 */
export async function counter(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const n = ctx.t.number;
  const today = localDate(ctx.store.timezone);
  const complete = form.get("intent") === "complete";
  const checklist = {
    id_checked: form.get("id_checked") === "on",
    form_4473_done: form.get("form_4473_done") === "on",
    background_proceed: form.get("background_proceed") === "on",
  };
  let nics: Partial<Transfer> = {};
  if (hasUpdate4(ctx.store)) {
    const result = String(form.get("nics_result") ?? "");
    const contacted = String(form.get("nics_contacted_on") ?? "");
    const transferDate = String(form.get("nics_transfer_date") ?? "");
    if (result && !NICS_RESULTS.includes(result as NicsResult)) back(ctx, "Pick a background check result from the list.");
    if ((contacted && !isDateString(contacted)) || (transferDate && !isDateString(transferDate))) back(ctx, "Check the dates on the background check.");
    if (contacted > today) back(ctx, `Order #${n}: the background check date can't be in the future.`);
    nics = {
      nics_result: (result || null) as NicsResult | null,
      nics_contacted_on: result && result !== "permit" ? contacted || null : null,
      nics_transfer_date: result === "delayed" ? transferDate || null : null,
    };
    if (nics.nics_result && nics.nics_result !== "permit" && !nics.nics_contacted_on) {
      back(ctx, `Order #${n}: enter the date you first contacted NICS.`);
    }
    const check = pickupCheck(nics, { allowDefaultProceed: !!ctx.store.allow_default_proceed, today });
    checklist.background_proceed = check.ok;
    if (complete && !check.ok) back(ctx, `Order #${n} can't be completed yet. ${check.message}`);
  }
  if (complete) {
    if (!Object.values(checklist).every(Boolean)) back(ctx, `Order #${n}: check the ID, the Form 4473 and the background check before completing the pickup.`);
    // Everything the bound book needs is checked before the order closes.
    const book = await pickupForBook(ctx, form, today);
    const updated = await update(ctx, { ...nics, checklist, status: "done", fee_paid: true });
    await notify(ctx.db, ctx.store, updated, "completed");
    let msg = `Order #${updated.number} picked up and closed.`;
    for (const line of book?.lines ?? []) {
      const out = await recordDisposition(ctx.db, ctx.store, line, book!.sale);
      msg += "error" in out
        ? ` The bound book was NOT updated for line ${line.number}: ${out.error} Record the sale from the bound book's to-do list.`
        : ` Bound book: ${out.msg}`;
    }
    back(ctx, msg);
  }
  await update(ctx, { ...nics, checklist });
  back(ctx, nics.nics_result === "denied"
    ? `Order #${n}: denial recorded. Do not transfer. Cancel the transfer and follow your denial procedure.`
    : `Checklist saved for order #${n}.`);
}

/**
 * With the bound book on, a pickup is also the firearm's disposition: the order's line(s)
 * must be in the book, the serial checked against the firearm, and the buyer's details
 * complete. Returns what to record once the order is closed, or nothing to record.
 */
async function pickupForBook(ctx: Ctx, form: FormData, today: string): Promise<{ lines: BookEntry[]; sale: DispositionFields } | null> {
  if (!bookOn(ctx.store)) return null;
  const n = ctx.t.number;
  let lines: BookEntry[];
  try {
    lines = await linesFor(ctx.db, ctx.store.id, "transfer_id", [ctx.t.id]);
  } catch {
    return back(ctx, `Order #${n}: Caliber couldn't check the bound book just now, so the pickup wasn't completed. Try again in a moment.`);
  }
  if (lines.length === 0) {
    return back(ctx, `Order #${n} isn't in the bound book yet. Open the order, choose "Log in bound book", then complete the pickup.`);
  }
  const open = lines.filter((l) => !l.disposed_on);
  if (open.length === 0) return null; // already recorded from the book
  if (form.get("serial_match") !== "on") {
    return back(ctx, `Order #${n}: check the serial number on the firearm against the bound book (${open.map((l) => l.serial).join(", ")}), then complete the pickup.`);
  }
  const sale = new FormData();
  sale.set("kind", "sale");
  sale.set("disposed_on", today);
  sale.set("name", String(form.get("buyer_name") ?? ""));
  sale.set("address", String(form.get("buyer_address") ?? ""));
  sale.set("form4473", String(form.get("form4473") ?? ""));
  const received = open.map((l) => l.acquired_on).sort().at(-1) ?? today;
  const r = readDisposition(sale, today, received, !!ctx.store.book_numbered_4473);
  if ("error" in r) return back(ctx, `Order #${n}: ${r.error}`);
  return { lines: open, sale: r.data };
}

export async function cancelTransfer(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, { status: "cancelled" });
  let open: BookEntry[] = [];
  let unchecked = false;
  if (bookOn(ctx.store)) {
    try {
      open = (await linesFor(ctx.db, ctx.store.id, "transfer_id", [ctx.t.id])).filter((l) => !l.disposed_on);
    } catch {
      unchecked = true;
    }
  }
  back(ctx, `Order #${ctx.t.number} cancelled.` + (open.length
    ? ` Its firearm is still on hand in the bound book (line ${open.map((l) => l.number).join(", ")}). When it leaves, such as back to the seller, record where it went from the bound book.`
    : unchecked ? " Caliber couldn't check the bound book just now. If its firearm is in the book, record where it goes from its line when it leaves."
    : ""));
}

export async function saveNotes(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const notes = String(form.get("notes") ?? "").slice(0, 2000).trim();
  await update(ctx, { notes: notes || null });
  back(ctx, `Notes saved for order #${ctx.t.number}.`);
}

/** The customer asked staff (in person or by phone) for texts. Recorded with the staff member in the audit log. */
export async function textsOn(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, optIn("staff", staffConsentText(ctx.store.notice_name)));
  back(ctx, `Texts on for order #${ctx.t.number}.`);
}

/** The customer asked to stop texts by any means other than replying STOP. */
export async function textsOff(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, optOut());
  back(ctx, `Texts off for order #${ctx.t.number}. ${ctx.t.customer_name} gets no more texts.`);
}

/** A store owner accepts the current Terms of Service and Privacy Policy. */
export async function acceptTerms(storeId: string, form: FormData) {
  const ctx = await staffContext(storeId);
  if (form.get("agree") !== "on") done(ctx.store.id, "Check the box to accept the Terms.");
  const { error } = await ctx.db.rpc("accept_terms", { p_store: ctx.store.id, p_version: TERMS_VERSION });
  done(ctx.store.id, error ? "Only the store owner can accept the Terms." : "Thanks. The Terms are accepted for your store.");
}
