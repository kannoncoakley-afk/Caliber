import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { z } from "zod";
import { staffContext } from "@/lib/staff";
import { normalizeUsPhone } from "@/lib/phone";
import { notify } from "@/lib/transfers";
import { optIn, staffConsentText } from "@/lib/consent";
import type { Transfer } from "@/lib/types";
import { Logo } from "@/components/Logo";

export const metadata: Metadata = { title: "New transfer" };

const WalkIn = z.object({
  name: z.string().trim().min(2, "Add the customer's name.").max(120),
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
  here: z.string().optional(),
  sms_ok: z.string().optional(),
  notify: z.string().optional(),
});

async function create(storeId: string, form: FormData) {
  "use server";
  const { db, store } = await staffContext(storeId);
  const v = WalkIn.safeParse(Object.fromEntries(form));
  if (!v.success) redirect(`/dashboard/new?store=${store.id}&error=${encodeURIComponent(v.error.issues[0].message)}`);
  const d = v.data!;
  const here = d.here === "on";
  const { data: t, error } = await db.from("transfers").insert({
    store_id: store.id, customer_name: d.name, customer_phone: d.phone, customer_email: d.email || null,
    firearm_type: d.firearm_type, item_description: d.item, source: d.source || null, tracking: d.tracking || null,
    fee_cents: store.transfer_fee_cents, status: here ? "arrived" : "expected", arrived_at: here ? new Date().toISOString() : null,
    ...(d.sms_ok === "on" ? optIn("staff", staffConsentText(store.notice_name)) : {}),
  }).select("*").single<Transfer>();
  if (error || !t) redirect(`/dashboard/new?store=${store.id}&error=${encodeURIComponent("Could not save. Check each field.")}`);
  const sent = d.notify === "on" ? await notify(db, store, t!, here ? "arrived" : "booked") : -1;
  const msg = sent === 0
    ? `Order #${t!.number} added. ${t!.customer_name} has no text opt-in or email, so give them a call.`
    : `Order #${t!.number} added for ${t!.customer_name}.`;
  redirect(`/dashboard?store=${store.id}&msg=${encodeURIComponent(msg)}`);
}

export default async function NewTransfer({ searchParams }: { searchParams: Promise<{ store?: string; error?: string }> }) {
  const sp = await searchParams;
  const { store } = await staffContext(sp.store);
  return (
    <>
      <header className="top"><Logo /><Link href={`/dashboard?store=${store.id}`}>Back to desk</Link></header>
      <main className="narrow">
        <h1>New transfer</h1>
        <p className="muted">For a box that arrived without an online booking, or a customer at the counter.</p>
        {sp.error && <p className="err" role="alert">{sp.error}</p>}
        <form className="stack card" action={create.bind(null, store.id)}>
          <div className="two">
            <div><label htmlFor="name">Customer name</label><input id="name" name="name" required /></div>
            <div><label htmlFor="phone">Mobile number</label><input id="phone" name="phone" inputMode="tel" required /></div>
          </div>
          <div><label htmlFor="email">Email (optional)</label><input id="email" name="email" type="email" /></div>
          <div className="two">
            <div><label htmlFor="firearm_type">Type</label><select id="firearm_type" name="firearm_type"><option value="handgun">Handgun</option><option value="long_gun">Long gun</option></select></div>
            <div><label htmlFor="item">Make and model</label><input id="item" name="item" required /></div>
          </div>
          <div className="two">
            <div><label htmlFor="source">Shipped from</label><input id="source" name="source" /></div>
            <div><label htmlFor="tracking">Tracking number</label><input id="tracking" name="tracking" autoComplete="off" /></div>
          </div>
          <label className="check"><input type="checkbox" name="here" defaultChecked />It's already here (mark as arrived)</label>
          <div className="consent">
            <label className="check"><input type="checkbox" name="sms_ok" />Customer agreed to get texts about this order</label>
            <p className="fine">Ask first, and check this only if they said yes. They can reply STOP anytime.</p>
          </div>
          <label className="check"><input type="checkbox" name="notify" defaultChecked />Send the first update now (text if they agreed, email if given)</label>
          <button type="submit">Add transfer</button>
        </form>
      </main>
    </>
  );
}
