import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Store } from "@/lib/types";
import { smsDisclosure } from "@/lib/consent";
import { DemoNotice } from "@/components/DemoNotice";
import { bookTransfer } from "./actions";
import { ReadError } from "@/lib/supabase/paged";

export const metadata: Metadata = { title: "Book a transfer", robots: { index: false } };

export default async function BookingPage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const { data: store, error: dbError } = await supabaseAdmin().from("stores")
    .select("*").eq("slug", slug).maybeSingle<Store>(); // every column, so is_demo shows up once update 0005 has run
  if (dbError) {
    console.error(`[booking page] database error: ${dbError.message}`);
    throw new ReadError(); // a dropped connection isn't "this link doesn't exist"
  }
  if (!store) notFound();
  const fee = (store.transfer_fee_cents / 100).toFixed(2);
  const texts = smsDisclosure(store.notice_name);

  return (
    <>
      <header className="top"><b>{store.name}</b></header>
      {store.is_demo && <DemoNotice />}
      <main className="narrow">
        <h1>Book a transfer</h1>
        <p className="muted">Bought a firearm online? Have it shipped to us. The ${fee} transfer fee is paid at pickup and includes {store.free_storage_days} days of free storage.</p>
        {error && <p className="err" role="alert">{error}</p>}
        <form className="stack card" action={bookTransfer.bind(null, store.slug)}>
          <div className="two">
            <div><label htmlFor="name">Full name</label><input id="name" name="name" autoComplete="name" required /></div>
            <div><label htmlFor="phone">Mobile number</label><input id="phone" name="phone" inputMode="tel" autoComplete="tel" required /></div>
          </div>
          <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" /></div>
          <div className="two">
            <div><label htmlFor="firearm_type">Type</label>
              <select id="firearm_type" name="firearm_type"><option value="handgun">Handgun</option><option value="long_gun">Long gun</option></select></div>
            <div><label htmlFor="item">Make and model</label><input id="item" name="item" required /></div>
          </div>
          <div className="two">
            <div><label htmlFor="source">Where you bought it</label><input id="source" name="source" placeholder="Online auction, retailer, private seller" /></div>
            <div><label htmlFor="tracking">Tracking number (optional)</label><input id="tracking" name="tracking" autoComplete="off" /></div>
          </div>
          <div style={{ position: "absolute", left: "-9999px" }} aria-hidden="true">
            <label htmlFor="website">Leave empty</label><input id="website" name="website" tabIndex={-1} autoComplete="off" />
          </div>
          <label className="check"><input type="checkbox" name="eligible" required />I am at least 21 for a handgun or 18 for a long gun, I can legally buy a firearm, and I will bring a valid photo ID.</label>
          <div className="consent">
            <label className="check"><input type="checkbox" name="sms_ok" />{texts.label}</label>
            <p className="fine">{texts.details} <Link href="/texting">Texting terms</Link> · <Link href="/privacy">Privacy policy</Link></p>
            <p className="fine">Prefer email? Leave the box unchecked and add your email above.</p>
          </div>
          <button type="submit">Book transfer</button>
        </form>
      </main>
    </>
  );
}
