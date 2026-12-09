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
import { isDateString, localDate } from "@/lib/dates";
import { NICS_RESULTS, pickupCheck } from "@/lib/safety";
import { hasUpdate4, type NicsResult, type Transfer } from "@/lib/types";

const done = (storeId: string, msg: string): never => {
  revalidatePath("/dashboard");
  redirect(`/dashboard?store=${storeId}&msg=${encodeURIComponent(msg)}`);
};

async function load(storeId: string, id: string) {
  const ctx = await staffContext(storeId);
  const { data: t } = await ctx.db.from("transfers").select("*").eq("id", id).eq("store_id", ctx.store.id).single<Transfer>();
  if (!t) done(ctx.store.id, "That transfer was not found.");
  return { ...ctx, t: t as Transfer };
}

async function update(ctx: Awaited<ReturnType<typeof load>>, patch: Partial<Transfer>) {
  const { data, error } = await ctx.db.from("transfers").update(patch).eq("id", ctx.t.id).select("*").single<Transfer>();
  if (error || !data) done(ctx.store.id, error?.message ?? "Update failed.");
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
  done(ctx.store.id, `Order #${updated.number} checked in. ${noticeOutcome(updated.customer_name, sent)}`);
}

export async function markArrived(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  const updated = await update(ctx, { status: "arrived" });
  const sent = await notify(ctx.db, ctx.store, updated, "arrived");
  done(ctx.store.id, `Order #${updated.number} marked arrived. ${noticeOutcome(updated.customer_name, sent)}`);
}

export async function schedulePickup(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const slot = String(form.get("slot") ?? "");
  if (!isOfferedSlot(slot, ctx.store.pickup_hours, ctx.store.timezone)) done(ctx.store.id, "Pick one of the offered times.");
  const updated = await update(ctx, { status: "scheduled", pickup_at: slot });
  const sent = await notify(ctx.db, ctx.store, updated, "scheduled");
  done(ctx.store.id, `Pickup booked for order #${updated.number}. ${noticeOutcome(updated.customer_name, sent)}`);
}

export async function sendReminder(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  const sent = await notify(ctx.db, ctx.store, ctx.t, "reminder");
  done(ctx.store.id, `Reminder for order #${ctx.t.number}. ${noticeOutcome(ctx.t.customer_name, sent)}`);
}

/**
 * Counter checklist and pickup. After update 0004 the background check is recorded as a
 * result and dates, and the pickup rule in src/lib/safety.ts decides whether it may close
 * (the database checks the same rule again).
 */
export async function counter(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const n = ctx.t.number;
  const complete = form.get("intent") === "complete";
  const checklist = {
    id_checked: form.get("id_checked") === "on",
    form_4473_done: form.get("form_4473_done") === "on",
    background_proceed: form.get("background_proceed") === "on",
  };
  let nics: Partial<Transfer> = {};
  if (hasUpdate4(ctx.store)) {
    const today = localDate(ctx.store.timezone);
    const result = String(form.get("nics_result") ?? "");
    const contacted = String(form.get("nics_contacted_on") ?? "");
    const transferDate = String(form.get("nics_transfer_date") ?? "");
    if (result && !NICS_RESULTS.includes(result as NicsResult)) done(ctx.store.id, "Pick a background check result from the list.");
    if ((contacted && !isDateString(contacted)) || (transferDate && !isDateString(transferDate))) done(ctx.store.id, "Check the dates on the background check.");
    if (contacted > today) done(ctx.store.id, `Order #${n}: the background check date can't be in the future.`);
    nics = {
      nics_result: (result || null) as NicsResult | null,
      nics_contacted_on: result && result !== "permit" ? contacted || null : null,
      nics_transfer_date: result === "delayed" ? transferDate || null : null,
    };
    if (nics.nics_result && nics.nics_result !== "permit" && !nics.nics_contacted_on) {
      done(ctx.store.id, `Order #${n}: enter the date you first contacted NICS.`);
    }
    const check = pickupCheck(nics, { allowDefaultProceed: !!ctx.store.allow_default_proceed, today });
    checklist.background_proceed = check.ok;
    if (complete && !check.ok) done(ctx.store.id, `Order #${n} can't be completed yet. ${check.message}`);
  }
  if (complete) {
    if (!Object.values(checklist).every(Boolean)) done(ctx.store.id, `Order #${n}: check the ID, the Form 4473 and the background check before completing the pickup.`);
    const updated = await update(ctx, { ...nics, checklist, status: "done", fee_paid: true });
    await notify(ctx.db, ctx.store, updated, "completed");
    done(ctx.store.id, `Order #${updated.number} picked up and closed.`);
  }
  await update(ctx, { ...nics, checklist });
  done(ctx.store.id, nics.nics_result === "denied"
    ? `Order #${n}: denial recorded. Do not transfer. Cancel the transfer and follow your denial procedure.`
    : `Checklist saved for order #${n}.`);
}

export async function cancelTransfer(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, { status: "cancelled" });
  done(ctx.store.id, `Order #${ctx.t.number} cancelled.`);
}

export async function saveNotes(storeId: string, id: string, form: FormData) {
  const ctx = await load(storeId, id);
  const notes = String(form.get("notes") ?? "").slice(0, 2000).trim();
  await update(ctx, { notes: notes || null });
  done(ctx.store.id, `Notes saved for order #${ctx.t.number}.`);
}

/** The customer asked staff (in person or by phone) for texts. Recorded with the staff member in the audit log. */
export async function textsOn(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, optIn("staff", staffConsentText(ctx.store.notice_name)));
  done(ctx.store.id, `Texts on for order #${ctx.t.number}.`);
}

/** The customer asked to stop texts by any means other than replying STOP. */
export async function textsOff(storeId: string, id: string) {
  const ctx = await load(storeId, id);
  await update(ctx, optOut());
  done(ctx.store.id, `Texts off for order #${ctx.t.number}. ${ctx.t.customer_name} gets no more texts.`);
}

/** A store owner accepts the current Terms of Service and Privacy Policy. */
export async function acceptTerms(storeId: string, form: FormData) {
  const ctx = await staffContext(storeId);
  if (form.get("agree") !== "on") done(ctx.store.id, "Check the box to accept the Terms.");
  const { error } = await ctx.db.rpc("accept_terms", { p_store: ctx.store.id, p_version: TERMS_VERSION });
  done(ctx.store.id, error ? "Only the store owner can accept the Terms." : "Thanks. The Terms are accepted for your store.");
}
