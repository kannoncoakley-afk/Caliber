"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { normalizeUsPhone } from "@/lib/phone";
import { notify } from "@/lib/transfers";
import { allow, clientIp } from "@/lib/ratelimit";
import { optIn, smsConsentText } from "@/lib/consent";
import type { Store, Transfer } from "@/lib/types";

const Booking = z.object({
  name: z.string().trim().min(2, "Add your full name.").max(120),
  phone: z.string().transform((v, ctx) => {
    const p = normalizeUsPhone(v);
    if (!p) ctx.addIssue({ code: "custom", message: "Add a valid US mobile number." });
    return p ?? "";
  }),
  email: z.union([z.literal(""), z.string().trim().email("Check the email address.")]),
  firearm_type: z.enum(["handgun", "long_gun"]),
  item: z.string().trim().min(2, "Add the make and model.").max(200),
  source: z.string().trim().max(120),
  tracking: z.string().trim().max(80),
  eligible: z.literal("on", { message: "Confirm the age and eligibility box." }),
  sms_ok: z.literal("on").optional(), // text opt-in: unchecked by default, never required
  website: z.literal(""), // honeypot: bots fill hidden fields
}).refine((v) => v.sms_ok === "on" || v.email !== "", {
  message: "Check the box to get texts, or add an email, so the store can tell you when it arrives.",
});

export async function bookTransfer(slug: string, form: FormData) {
  const parsed = Booking.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    redirect(`/s/${encodeURIComponent(slug)}?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }
  const v = parsed.data;
  const db = supabaseAdmin();
  const { data: store } = await db.from("stores").select("*").eq("slug", slug).single<Store>();
  if (!store) redirect("/");

  // Spam protection: 5 bookings per hour per visitor, 300 per day per store.
  const ip = await clientIp();
  if (!(await allow(`book:ip:${ip}`, 5, 3600)) || !(await allow(`book:store:${store.id}`, 300, 86400))) {
    redirect(`/s/${encodeURIComponent(slug)}?error=${encodeURIComponent("Too many bookings from this connection. Please call the store.")}`);
  }

  const { data: t, error } = await db.from("transfers").insert({
    store_id: store.id,
    customer_name: v.name,
    customer_phone: v.phone,
    customer_email: v.email || null,
    firearm_type: v.firearm_type,
    item_description: v.item,
    source: v.source || null,
    tracking: v.tracking || null,
    fee_cents: store.transfer_fee_cents,
    // Saves the exact words the customer agreed to, as shown on the booking page.
    ...(v.sms_ok === "on" ? optIn("booking_page", smsConsentText(store.notice_name)) : {}),
  }).select("*").single<Transfer>();
  if (error || !t) redirect(`/s/${encodeURIComponent(slug)}?error=${encodeURIComponent("Something went wrong. Please try again.")}`);

  await notify(db, store, t, "booked");
  redirect(`/t/${t.public_token}?new=1`);
}
