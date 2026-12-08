"use server";

import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { allow } from "@/lib/ratelimit";
import { optIn, optOut, smsConsentText } from "@/lib/consent";
import type { Store, WorkTicket } from "@/lib/types";

/** The customer turns texts about their service order on (with the opt-in box) or off. */
export async function setTicketTexts(token: string, form: FormData) {
  if (!/^[0-9a-f]{32}$/.test(token)) redirect("/");
  if (!(await allow(`ticket-texts:${token}`, 10, 3600))) redirect(`/w/${token}?texts=busy`);
  const db = supabaseAdmin();
  const { data: t } = await db.from("work_tickets").select("id, store_id, status").eq("public_token", token)
    .maybeSingle<Pick<WorkTicket, "id" | "store_id" | "status">>();
  if (!t) redirect("/");
  if (t.status === "picked_up" || t.status === "cancelled") redirect(`/w/${token}`);
  if (form.get("intent") === "on") {
    if (form.get("sms_ok") !== "on") redirect(`/w/${token}?texts=check`);
    const { data: store } = await db.from("stores").select("notice_name").eq("id", t.store_id).single<Pick<Store, "notice_name">>();
    if (!store) redirect("/");
    await db.from("work_tickets").update(optIn("tracking_page", smsConsentText(store.notice_name, "tracking"))).eq("id", t.id);
    redirect(`/w/${token}?texts=on`);
  }
  await db.from("work_tickets").update(optOut()).eq("id", t.id);
  redirect(`/w/${token}?texts=off`);
}
