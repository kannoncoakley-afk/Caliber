"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { staffContext } from "@/lib/staff";
import { normalizeUsPhone } from "@/lib/phone";
import { parseCents } from "@/lib/money";
import { isDateString, localDate } from "@/lib/dates";
import { optIn, optOut, staffConsentText } from "@/lib/consent";
import { notifyTicket } from "@/lib/ticket-notices";
import { noticeOutcome } from "@/lib/notify/outcome";
import { TICKET_CATEGORIES, TICKET_STATUS_LABEL, isClosed, nextStatuses } from "@/lib/tickets";
import { hasUpdate4, hasUpdate6, type BookEntry, type Store, type TicketCategory, type TicketStatus, type WorkTicket } from "@/lib/types";
import { readDisposition, type DispositionFields } from "@/lib/book";
import { linesFor, recordDisposition } from "@/lib/book-data";

const go = (path: string, msg: string, key: "msg" | "error" = "msg"): never => {
  revalidatePath("/dashboard/tickets");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}`);
};

async function loadTicket(storeId: string, id: string) {
  const ctx = await staffContext(storeId);
  const page = `/dashboard/tickets/${id}?store=${ctx.store.id}`;
  const { data: t } = await ctx.db.from("work_tickets").select("*").eq("id", id).eq("store_id", ctx.store.id).maybeSingle<WorkTicket>();
  if (!t) go(`/dashboard/tickets?store=${ctx.store.id}`, "That ticket was not found.", "error");
  return { ...ctx, t: t as WorkTicket, page };
}

type Ctx = Awaited<ReturnType<typeof loadTicket>>;

const bookOn = (store: Store) => hasUpdate6(store) && !!store.book_enabled;

/** Kept from one day to the next: the firearm belongs in the bound book. */
const keptOvernight = (t: WorkTicket, tz: string) => localDate(tz, new Date(t.received_at)) < localDate(tz);

async function save(ctx: Ctx, patch: Partial<WorkTicket>) {
  const { data, error } = await ctx.db.from("work_tickets").update(patch).eq("id", ctx.t.id).select("*").single<WorkTicket>();
  if (error || !data) {
    go(ctx.page, error?.message.includes("person who left it") ? "Check the ID first: a firearm goes back only to the person who left it."
      : error?.message.includes("someone on your team") ? "Assign the ticket to someone on your team."
      : error?.message.includes("cannot be reopened") ? "This ticket is closed. Open a new ticket for more work."
      : "Could not save. Check each field.", "error");
  }
  return data as WorkTicket;
}

const NewTicket = z.object({
  name: z.string().trim().min(2, "Add the customer's name.").max(120),
  phone: z.string().transform((v, c) => {
    const p = normalizeUsPhone(v);
    if (!p) c.addIssue({ code: "custom", message: "Add a valid US mobile number." });
    return p ?? "";
  }),
  email: z.union([z.literal(""), z.string().trim().email("Check the email address.")]),
  category: z.enum(TICKET_CATEGORIES as [TicketCategory, ...TicketCategory[]]),
  item: z.string().trim().min(2, "Describe the item: make, model, type.").max(200),
  serial: z.string().trim().max(60),
  work: z.string().trim().min(2, "Describe the work requested.").max(2000),
  promised_on: z.string().refine((v) => v === "" || isDateString(v), "Check the promised date."),
  assigned_to: z.union([z.literal(""), z.string().uuid()]),
});

export async function createTicket(storeId: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  const back = `/dashboard/tickets/new?store=${store.id}`;
  if (!hasUpdate4(store)) go(back, "Run database update 0004 first.", "error");
  const v = NewTicket.safeParse(Object.fromEntries(form));
  if (!v.success) go(back, v.error.issues[0].message, "error");
  const d = v.data!;
  const estimate = parseCents(form.get("estimate"), 10_000_000);
  if (estimate === undefined) go(back, "Check the estimate: a number like 85 or 85.00.", "error");
  if (d.promised_on && d.promised_on < localDate(store.timezone)) go(back, "The promised date can't be in the past.", "error");
  const isFirearm = form.get("is_firearm") === "on";
  const { data: t, error } = await db.from("work_tickets").insert({
    store_id: store.id, category: d.category, customer_name: d.name, customer_phone: d.phone,
    customer_email: d.email || null, item_description: d.item, serial: d.serial || null, is_firearm: isFirearm,
    work_requested: d.work, promised_on: d.promised_on || null, estimate_cents: estimate,
    assigned_to: d.assigned_to || null, logged_in_book: isFirearm && !bookOn(store) && form.get("logged_in_book") === "on",
    ...(form.get("sms_ok") === "on" ? optIn("staff", staffConsentText(store.notice_name)) : {}),
  }).select("*").single<WorkTicket>();
  if (error || !t) go(back, error?.message.includes("someone on your team") ? "Assign the ticket to someone on your team." : "Could not save. Check each field.", "error");
  const sent = form.get("notify") === "on" ? await notifyTicket(db, store, t!, "ticket_received") : null;
  const reached = !sent ? "" : sent.results.length === 0
    ? ` ${t!.customer_name} has no text opt-in or email, so call them when it's ready.`
    : ` ${noticeOutcome(t!.customer_name, sent)}`;
  go(`/dashboard/tickets/${t!.id}?store=${store.id}`,
    `Ticket #${t!.number} opened.${reached}${!isFirearm || t!.logged_in_book ? ""
      : bookOn(store) ? " If the firearm stays overnight, log it in the bound book (the button is on this ticket)."
      : " If the firearm stays overnight, log it in your A&D bound book."}`);
}

export async function setTicketStatus(storeId: string, id: string, status: TicketStatus) {
  const ctx = await loadTicket(storeId, id);
  if (!nextStatuses(ctx.t.status).includes(status)) go(ctx.page, "That status change isn't available.", "error");
  const t = await save(ctx, { status });
  if (status === "ready") {
    const sent = await notifyTicket(ctx.db, ctx.store, t, "ticket_ready");
    go(ctx.page, `Ticket #${t.number} is ready. ${noticeOutcome(t.customer_name, sent)}`);
  }
  go(ctx.page, `Ticket #${t.number}: ${TICKET_STATUS_LABEL[status]}.`);
}

export async function saveTicketDetails(storeId: string, id: string, form: FormData) {
  const ctx = await loadTicket(storeId, id);
  const work = String(form.get("work_requested") ?? "").trim();
  if (work.length < 2 || work.length > 2000) go(ctx.page, "Describe the work requested.", "error");
  const estimate = parseCents(form.get("estimate"), 10_000_000);
  const final = parseCents(form.get("final"), 10_000_000);
  if (estimate === undefined || final === undefined) go(ctx.page, "Check the dollar amounts: numbers like 85 or 85.00.", "error");
  const promised = String(form.get("promised_on") ?? "");
  if (promised && !isDateString(promised)) go(ctx.page, "Check the promised date.", "error");
  const assigned = String(form.get("assigned_to") ?? "");
  if (assigned && !z.string().uuid().safeParse(assigned).success) go(ctx.page, "Pick someone from the list.", "error");
  const isFirearm = form.get("is_firearm") === "on";
  await save(ctx, {
    work_requested: work, work_done: String(form.get("work_done") ?? "").trim().slice(0, 4000) || null,
    promised_on: promised || null, estimate_cents: estimate, final_cents: final, assigned_to: assigned || null,
    serial: String(form.get("serial") ?? "").trim().slice(0, 60) || null, is_firearm: isFirearm,
    logged_in_book: isFirearm && (bookOn(ctx.store) ? ctx.t.logged_in_book : form.get("logged_in_book") === "on"),
    paid: form.get("paid") === "on",
  });
  go(ctx.page, "Saved.");
}

export async function markLogged(storeId: string, id: string) {
  const ctx = await loadTicket(storeId, id);
  await save(ctx, { logged_in_book: true });
  go(ctx.page, "Marked as logged in the A&D bound book.");
}

export async function addTicketNote(storeId: string, id: string, form: FormData) {
  const ctx = await loadTicket(storeId, id);
  const body = String(form.get("note") ?? "").trim().slice(0, 2000);
  if (body.length < 2) go(ctx.page, "Write a note first.", "error");
  const { error } = await ctx.db.from("ticket_events").insert({ store_id: ctx.store.id, ticket_id: ctx.t.id, kind: "note", body });
  go(ctx.page, error ? "Could not add the note." : "Note added to the work log.", error ? "error" : "msg");
}

/** Parts from inventory used on the job: lowers stock and shows in the work log. */
export async function addTicketPart(storeId: string, id: string, form: FormData) {
  const ctx = await loadTicket(storeId, id);
  const itemId = String(form.get("item_id") ?? "");
  const qty = Number(form.get("qty"));
  if (!z.string().uuid().safeParse(itemId).success) go(ctx.page, "Pick a part from inventory.", "error");
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) go(ctx.page, "Enter how many you used.", "error");
  const { error } = await ctx.db.from("inventory_moves").insert({
    store_id: ctx.store.id, item_id: itemId, delta: -qty, reason: "used_in_repair", ticket_id: ctx.t.id,
  });
  go(ctx.page, error ? (error.message.includes("not enough stock") ? "Not enough of that part in stock." : "Could not record the part.") : "Part recorded and taken out of stock.", error ? "error" : "msg");
}

/**
 * The customer collects the item. A firearm needs the ID check. With the bound book on, a
 * firearm kept overnight must be in the book first, and its return is written there too.
 */
export async function returnTicket(storeId: string, id: string, form: FormData) {
  const ctx = await loadTicket(storeId, id);
  if (isClosed(ctx.t.status)) go(ctx.page, "This ticket is already closed.", "error");
  const checked = form.get("id_checked") === "on";
  if (ctx.t.is_firearm && !checked) go(ctx.page, "Check the ID first: a firearm goes back only to the person who left it. Anyone else needs a Form 4473.", "error");
  const final = parseCents(form.get("final"), 10_000_000);
  if (final === undefined) go(ctx.page, "Check the final amount: a number like 85 or 85.00.", "error");
  const book = await returnForBook(ctx);
  const t = await save(ctx, {
    status: "picked_up", returned_to_owner_checked: checked, final_cents: final ?? ctx.t.final_cents, paid: form.get("paid") === "on",
  });
  let msg = `Ticket #${t.number} closed: returned to ${t.customer_name}.`;
  for (const { line, ret } of book) {
    const out = await recordDisposition(ctx.db, ctx.store, line, ret);
    msg += "error" in out
      ? ` The bound book was NOT updated for line ${line.number}: ${out.error} Record the return from the bound book's to-do list.`
      : ` Bound book: ${out.msg}`;
  }
  if (!bookOn(ctx.store) && t.is_firearm && t.logged_in_book) msg += " Record the return in your A&D bound book.";
  go(ctx.page, msg);
}

/** The ticket's open lines and their returns, checked before the ticket closes. */
async function returnForBook(ctx: Ctx): Promise<{ line: BookEntry; ret: DispositionFields }[]> {
  if (!bookOn(ctx.store) || !ctx.t.is_firearm) return [];
  let lines: BookEntry[];
  try {
    lines = await linesFor(ctx.db, ctx.store.id, "ticket_id", [ctx.t.id]);
  } catch {
    return go(ctx.page, "Caliber couldn't check the bound book just now, so the ticket wasn't closed. Try again in a moment.", "error");
  }
  if (lines.length === 0 && keptOvernight(ctx.t, ctx.store.timezone)) {
    return go(ctx.page, "This firearm was kept overnight, so it must be in the bound book before it goes back. Log it in the bound book, then return it.", "error");
  }
  const today = localDate(ctx.store.timezone);
  const out: { line: BookEntry; ret: DispositionFields }[] = [];
  for (const line of lines.filter((l) => !l.disposed_on)) {
    // It goes back to the person who left it: the name and address it was received from.
    const ret = new FormData();
    ret.set("kind", "return");
    ret.set("disposed_on", today);
    ret.set("name", line.acquired_from_name);
    ret.set("address", line.acquired_from_address ?? "");
    ret.set("license", line.acquired_from_license ?? "");
    const r = readDisposition(ret, today, line.acquired_on, !!ctx.store.book_numbered_4473);
    if ("error" in r) {
      return go(ctx.page, `Line ${line.number} in the bound book needs fixing before the return can be recorded: ${r.error} Record the return from the line instead.`, "error");
    }
    out.push({ line, ret: r.data });
  }
  return out;
}

export async function cancelTicket(storeId: string, id: string) {
  const ctx = await loadTicket(storeId, id);
  if (isClosed(ctx.t.status)) go(ctx.page, "This ticket is already closed.", "error");
  const t = await save(ctx, { status: "cancelled" });
  let open: BookEntry[] = [];
  let unchecked = false;
  if (bookOn(ctx.store) && t.is_firearm) {
    try {
      open = (await linesFor(ctx.db, ctx.store.id, "ticket_id", [t.id])).filter((l) => !l.disposed_on);
    } catch {
      unchecked = true;
    }
  }
  go(ctx.page, `Ticket #${t.number} cancelled.` + (open.length
    ? ` Its firearm is still on hand in the bound book (line ${open.map((l) => l.number).join(", ")}). When it goes back, record the return from the bound book.`
    : unchecked ? " Caliber couldn't check the bound book just now. If its firearm is in the book, record the return from its line when it goes back."
    : ""));
}

export async function remindTicket(storeId: string, id: string) {
  const ctx = await loadTicket(storeId, id);
  if (ctx.t.status !== "ready") go(ctx.page, "Reminders are for tickets that are ready for pickup.", "error");
  const sent = await notifyTicket(ctx.db, ctx.store, ctx.t, "ticket_reminder");
  go(ctx.page, `Reminder for ticket #${ctx.t.number}. ${noticeOutcome(ctx.t.customer_name, sent)}`);
}

/** The customer told staff they want texts, or asked to stop them. */
export async function ticketTexts(storeId: string, id: string, on: boolean) {
  const ctx = await loadTicket(storeId, id);
  await save(ctx, on ? optIn("staff", staffConsentText(ctx.store.notice_name)) : optOut());
  go(ctx.page, on ? "Texts on for this ticket." : "Texts off. No more texts about this ticket.");
}
