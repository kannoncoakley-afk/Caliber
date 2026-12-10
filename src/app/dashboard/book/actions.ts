"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canManage, staffContext } from "@/lib/staff";
import { formatDay, localDate } from "@/lib/dates";
import { allRows } from "@/lib/supabase/paged";
import { NO_SERIAL, acquisitionDue, clean, correctionChanges, lateFlags, openWeekdays, readDisposition, readEntry } from "@/lib/book";
import { friendlyBookError as friendly, recordDisposition } from "@/lib/book-data";
import { hasUpdate6, type BookEntry, type Store } from "@/lib/types";
import type { FormResult } from "@/components/KeepForm";

const uuid = z.string().uuid();

const done = (path: string, msg: string): never => {
  revalidatePath("/dashboard", "layout");
  const [base, hash] = path.split("#"); // the message goes in the query, before any #section
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}${hash ? `#${hash}` : ""}`);
};

const lineLink = (store: Store, id: string) => `/dashboard/book/${id}?store=${store.id}`;

/** A new line: a firearm received. Clerks and up. */
export async function saveBookEntry(storeId: string, _prev: FormResult, form: FormData): Promise<FormResult> {
  const { db, store } = await staffContext(storeId);
  if (!hasUpdate6(store)) return { error: "Run database update 0006 first (Settings shows how)." };
  if (!store.book_enabled) return { error: "Turn on the bound book in Settings first." };
  const r = readEntry(form, localDate(store.timezone));
  if ("error" in r) return { error: r.error };
  const d = r.data;
  const link = (k: string) => {
    const v = String(form.get(k) ?? "");
    return uuid.safeParse(v).success ? v : null;
  };
  const [transfer_id, ticket_id, item_id] = [link("transfer_id"), link("ticket_id"), link("item_id")];

  const target = transfer_id ? { key: "transfer_id" as const, param: "p_transfer", id: transfer_id, noun: "this order" }
    : ticket_id ? { key: "ticket_id" as const, param: "p_ticket", id: ticket_id, noun: "this service ticket" }
    : item_id ? { key: "item_id" as const, param: "p_item", id: item_id, noun: "this inventory item" } : null;

  // The same serial already on hand is usually a misread serial, a double entry, or a line
  // brought forward from the paper book that isn't tied to its order yet.
  if (!NO_SERIAL.includes(d.serial.toUpperCase()) && form.get("confirm_serial") !== "on") {
    type OnHand = Pick<BookEntry, "id" | "number" | "manufacturer" | "model" | "serial" | "transfer_id" | "ticket_id" | "item_id">;
    let onHand: OnHand[];
    try {
      onHand = await allRows<OnHand>((a, b) => db.from("book_entries").select("id, number, manufacturer, model, serial, transfer_id, ticket_id, item_id")
        .eq("store_id", store.id).is("disposed_on", null).order("number").range(a, b), 500);
    } catch {
      return { error: "Caliber couldn't check the book for this serial just now, so nothing was saved. Try again in a moment." };
    }
    const same = onHand.filter((e) => e.serial.trim().toUpperCase() === d.serial.toUpperCase());
    const dup = same.find((e) => e.manufacturer.trim().toLowerCase() === d.manufacturer.toLowerCase()) ?? same[0];
    if (dup) {
      const sameMaker = dup.manufacturer.trim().toLowerCase() === d.manufacturer.toLowerCase();
      const linkable = !!target && !dup[target.key];
      if (linkable && form.get("link_existing") === "on") {
        const { error } = await db.rpc("book_link", { p_entry: dup.id, [target.param]: target.id });
        if (error) return { error: friendly(error.message, error.code) };
        return goBack(form, store, { transfer_id, ticket_id, item_id }, dup.id,
          `Line ${dup.number} (${dup.manufacturer} ${dup.model}, serial ${dup.serial}) is now linked to ${target.noun.replace("this ", "the ")}. Nothing new was written in the book.`);
      }
      if (linkable) {
        return {
          error: `Serial ${d.serial} is already on hand on line ${dup.number} (${dup.manufacturer} ${dup.model}). If that's this firearm, link that line instead of writing it twice.`
            + (sameMaker ? "" : " If it's a different firearm, check the serial and the manufacturer."),
          confirm: { name: "link_existing", label: `Link line ${dup.number} to ${target.noun}` },
        };
      }
      if (sameMaker) {
        return { error: `${dup.manufacturer} serial ${dup.serial} is already on hand on line ${dup.number}, so it's already in the book. Check the serial on the firearm.` };
      }
      return {
        error: `Serial ${d.serial} is already on hand on line ${dup.number} (${dup.manufacturer} ${dup.model}). Check the serial on the firearm. If this really is a different firearm with the same serial, tick the box and save again.`,
        confirm: { name: "confirm_serial", label: `This is a different firearm from line ${dup.number}` },
      };
    }
  }

  const { data: e, error } = await db.from("book_entries")
    .insert({ store_id: store.id, ...d, transfer_id, ticket_id, item_id }).select("*").single<BookEntry>();
  if (error || !e) return { error: friendly(error?.message, error?.code) };
  const open = openWeekdays(store.pickup_hours);
  const late = lateFlags(e, store.timezone, open).acquisition;
  const msg = `Saved as line ${e.number}: ${e.manufacturer} ${e.model}, serial ${e.serial}.`
    + (late ? ` It was due by ${formatDay(acquisitionDue(e.acquired_on, open))}, so it shows as a late entry.` : "");
  return goBack(form, store, { transfer_id, ticket_id, item_id }, e.id, msg);
}

/** After saving or linking a line: back to the desk, the book, the ticket or the item, else the line. */
function goBack(form: FormData, store: Store, links: { transfer_id: string | null; ticket_id: string | null; item_id: string | null },
  lineId: string, msg: string): never {
  const back = String(form.get("back") ?? "");
  if (back === "desk") done(`/dashboard?store=${store.id}`, msg);
  if (back === "book") done(`/dashboard/book?store=${store.id}`, msg);
  if (back === "ticket" && links.ticket_id) done(`/dashboard/tickets/${links.ticket_id}?store=${store.id}`, msg);
  if (back === "item" && links.item_id) done(`/dashboard/inventory/${links.item_id}?store=${store.id}`, msg);
  return done(lineLink(store, lineId), msg);
}

export async function disposeLine(storeId: string, id: string, _prev: FormResult, form: FormData): Promise<FormResult> {
  const { db, store } = await staffContext(storeId);
  const { data: e } = await db.from("book_entries").select("*").eq("id", id).eq("store_id", store.id).maybeSingle<BookEntry>();
  if (!e) return { error: "That line was not found." };
  if (e.disposed_on) return { error: `Line ${e.number} already has a disposition. An owner or manager can correct it.` };
  const r = readDisposition(form, localDate(store.timezone), e.acquired_on, !!store.book_numbered_4473);
  if ("error" in r) return { error: r.error };
  const out = await recordDisposition(db, store, e, r.data);
  if ("error" in out) return { error: out.error };
  return done(lineLink(store, e.id), out.msg);
}

/** Fixes a mistake. Owners and managers, with a reason; the replaced values are kept. */
export async function correctLine(storeId: string, id: string, _prev: FormResult, form: FormData): Promise<FormResult> {
  const { db, store, role } = await staffContext(storeId);
  if (!canManage(role)) return { error: "Only an owner or manager can correct the bound book." };
  const { data: e } = await db.from("book_entries").select("*").eq("id", id).eq("store_id", store.id).maybeSingle<BookEntry>();
  if (!e) return { error: "That line was not found." };
  const reason = clean(form.get("reason"));
  if (!reason || reason.length < 3) return { error: "Say why you're correcting this line, such as \"Serial misread at check-in\"." };
  if (reason.length > 500) return { error: "Keep the reason under 500 characters." };
  const changes = correctionChanges(e, form);
  if (form.get("remove_disposition") === "on") {
    for (const k of Object.keys(changes)) if (k.startsWith("disposed_")) delete changes[k as keyof typeof changes];
    changes.disposed_on = "";
  }
  if (Object.keys(changes).length === 0) return { error: "Nothing changed. Edit the fields that are wrong, then save." };
  const { error } = await db.rpc("book_correct", { p_entry: e.id, p_changes: changes, p_reason: reason });
  if (error) return { error: friendly(error.message, error.code) };
  return done(lineLink(store, e.id), `Line ${e.number} corrected. The values it replaced are kept in its history.`);
}

/** Owner only: turn the book on or off, numbered 4473s, license number. */
export async function saveBookSettings(storeId: string, form: FormData) {
  const { db, store, role } = await staffContext(storeId);
  const back = (key: "book_msg" | "book_error", msg: string): never => {
    revalidatePath("/dashboard", "layout");
    redirect(`/dashboard/settings?store=${store.id}&${key}=${encodeURIComponent(msg)}#book`);
  };
  if (role !== "owner") back("book_error", "Only the owner can change bound book settings.");
  if (!hasUpdate6(store)) back("book_error", "Run database update 0006 first.");
  const enabled = form.get("book_enabled") === "on";
  if (enabled && !store.book_enabled && form.get("understand") !== "on") {
    back("book_error", "Tick the box to confirm you've read what switching to an electronic book means.");
  }
  const { error } = await db.rpc("set_book_settings", {
    p_store: store.id, p_enabled: enabled, p_numbered_4473: form.get("numbered_4473") === "on",
    p_license_number: String(form.get("license_number") ?? ""),
  });
  if (error) back("book_error", error.message.includes("license") ? "Check the license number, such as 1-23-456-78-9A-12345." : "Could not save the bound book settings.");
  back("book_msg", enabled === !!store.book_enabled ? "Bound book settings saved."
    : enabled ? "Your bound book is on. Log each firearm you receive, and bring forward what's already on hand." : "The bound book is off. Its lines are kept and can still be viewed and printed.");
}

