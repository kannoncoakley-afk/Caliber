"use server";

import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isOfferedSlot } from "@/lib/slots";
import { notify } from "@/lib/transfers";
import { allow } from "@/lib/ratelimit";
import { optIn, optOut, smsConsentText } from "@/lib/consent";
import type { Store, Transfer } from "@/lib/types";

export async function choosePickup(token: string, form: FormData) {
  if (!/^[0-9a-f]{32}$/.test(token)) redirect("/");
  const slot = String(form.get("slot") ?? "");
  if (!(await allow(`pickup:${token}`, 10, 3600))) redirect(`/t/${token}?error=1`);
  const db = supabaseAdmin();
  const { data: t } = await db.from("transfers").select("*").eq("public_token", token).single<Transfer>();
  if (!t) redirect("/");
  const { data: store } = await db.from("stores").select("*").eq("id", t.store_id).single<Store>();
  if (!store) redirect("/");
  if (!["arrived", "scheduled"].includes(t.status) || !isOfferedSlot(slot, store.pickup_hours, store.timezone)) {
    redirect(`/t/${token}?error=1`);
  }
  const { data: updated } = await db.from("transfers")
    .update({ status: "scheduled", pickup_at: slot }).eq("id", t.id).select("*").single<Transfer>();
  if (updated) await notify(db, store, updated, "scheduled");
  redirect(`/t/${token}`);
}

/** The customer turns texts on (with the opt-in box) or off from their order page. */
export async function setTexts(token: string, form: FormData) {
  if (!/^[0-9a-f]{32}$/.test(token)) redirect("/");
  if (!(await allow(`texts:${token}`, 10, 3600))) redirect(`/t/${token}?texts=busy`);
  const db = supabaseAdmin();
  const { data: t } = await db.from("transfers").select("*").eq("public_token", token).single<Transfer>();
  if (!t) redirect("/");
  if (form.get("intent") === "on") {
    if (form.get("sms_ok") !== "on") redirect(`/t/${token}?texts=check`);
    const { data: store } = await db.from("stores").select("notice_name").eq("id", t.store_id).single<Pick<Store, "notice_name">>();
    if (!store) redirect("/");
    await db.from("transfers").update(optIn("tracking_page", smsConsentText(store.notice_name, "tracking"))).eq("id", t.id);
    redirect(`/t/${token}?texts=on`);
  }
  await db.from("transfers").update(optOut()).eq("id", t.id);
  redirect(`/t/${token}?texts=off`);
}
