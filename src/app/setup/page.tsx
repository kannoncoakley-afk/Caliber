import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { Logo } from "@/components/Logo";
import { TERMS_VERSION } from "@/lib/legal";
import { DEMO_DEFAULT_NAME } from "@/lib/demo";
import { SubmitButton } from "@/components/SubmitButton";
import { makeDemoStore } from "@/app/dashboard/demo/actions";

export const metadata: Metadata = { title: "Set up your store" };

async function createStore(form: FormData) {
  "use server";
  const db = await supabaseServer();
  const slug = String(form.get("slug")).toLowerCase().trim();
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) redirect("/setup?error=" + encodeURIComponent("Booking link: 3 to 40 lowercase letters, numbers or dashes."));
  if (form.get("terms") !== "on") redirect("/setup?error=" + encodeURIComponent("Accept the Terms of Service and Privacy Policy to continue."));
  const { error } = await db.rpc("create_store", {
    p_slug: slug, p_name: String(form.get("name")).trim(), p_notice_name: String(form.get("notice_name")).trim(),
    p_ffl_ship_to: String(form.get("ffl_ship_to") ?? ""), p_terms_version: TERMS_VERSION,
  });
  if (error) redirect("/setup?error=" + encodeURIComponent(error.code === "23505" ? "That booking link is taken." : "Could not create the store. Check each field."));
  redirect("/dashboard");
}

export default async function Setup({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await searchParams;
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Set up your store</h1>
        {error && <p className="err" role="alert">{error}</p>}
        <form className="stack card" action={createStore}>
          <div><label htmlFor="name">Store name</label><input id="name" name="name" required placeholder="Cedar Valley Firearms LLC" /></div>
          <div><label htmlFor="notice_name">Name used in texts</label><input id="notice_name" name="notice_name" required maxLength={40} placeholder="Cedar Valley" />
            <p className="muted">Leave out words like firearms or guns. Phone carriers filter them.</p></div>
          <div><label htmlFor="slug">Booking link</label><input id="slug" name="slug" required pattern="[a-z0-9-]{3,40}" placeholder="cedar-valley" />
            <p className="muted">Customers book at /s/your-link.</p></div>
          <div><label htmlFor="ffl_ship_to">Ship-to details for sellers</label>
            <textarea id="ffl_ship_to" name="ffl_ship_to" rows={4} placeholder={"Store legal name\nStreet address\nCity, State ZIP\nFFL number"} /></div>
          <label className="check"><input type="checkbox" name="terms" required />
            <span>I agree to the <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link> for my store.</span></label>
          <button type="submit">Create store</button>
        </form>
        <section className="card stack tight">
          <h2>Just looking? Try a demo store first</h2>
          <p>Get a store full of sample orders, service tickets and stock to click through. It never sends texts or emails, and you can delete it any time.</p>
          <form action={makeDemoStore.bind(null, "setup")} className="stack">
            <div><label htmlFor="demo_name">Demo store name</label><input id="demo_name" name="name" maxLength={120} placeholder={DEMO_DEFAULT_NAME} /></div>
            <label className="check"><input type="checkbox" name="terms" required />
              <span>I agree to the <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link> for the demo store.</span></label>
            <div><SubmitButton className="alt" busy="Making the demo store…">Make a demo store</SubmitButton></div>
          </form>
        </section>
      </main>
    </>
  );
}
