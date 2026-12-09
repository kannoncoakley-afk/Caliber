import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { StaffHeader } from "@/components/StaffHeader";
import { smsIsConnected } from "@/lib/notify";
import { DemoSection } from "./DemoSection";
import { BookSection } from "./BookSection";

export const metadata: Metadata = { title: "Store settings" };
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

async function save(storeId: string, form: FormData) {
  "use server";
  const { db, store } = await staffContext(storeId);
  const hours: Record<string, string[]> = {};
  for (const d of DAYS) {
    const times = String(form.get(`h_${d}`) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (times.some((t) => !/^([01]?\d|2[0-3]):[0-5]\d$/.test(t))) redirect(`/dashboard/settings?store=${store.id}&error=${encodeURIComponent(`Times for ${d} must look like 11:00, 16:30`)}`);
    if (times.length) hours[d] = times;
  }
  const { error } = await db.from("stores").update({
    name: String(form.get("name")).trim(),
    notice_name: String(form.get("notice_name")).trim(),
    phone: String(form.get("phone") ?? "").trim() || null,
    ffl_ship_to: String(form.get("ffl_ship_to") ?? ""),
    timezone: String(form.get("timezone")),
    transfer_fee_cents: Math.round(Number(form.get("fee")) * 100),
    free_storage_days: Number(form.get("free_days")),
    pickup_hours: hours,
  }).eq("id", store.id);
  redirect(`/dashboard/settings?store=${store.id}&${error ? `error=${encodeURIComponent("Only owners and managers can change settings, and every field must be valid.")}` : "saved=1"}`);
}

export default async function Settings({ searchParams }: { searchParams: Promise<{ store?: string; error?: string; saved?: string; demo_error?: string; book_msg?: string; book_error?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { store, role } = ctx;
  return (
    <>
      <StaffHeader ctx={ctx} current="settings" />
      <main className="narrow">
        <h1>Store settings</h1>
        {role === "clerk" && <p className="muted">Only owners and managers can save changes.</p>}
        {sp.error && <p className="err" role="alert">{sp.error}</p>}
        {sp.saved && <p className="panel" role="status">Saved.</p>}
        <p className="muted">Two-step sign-in, auto sign-out and the delayed background check rule are on the <Link href={`/dashboard/security?store=${store.id}`}>Security</Link> page.</p>
        <form className="stack card" action={save.bind(null, store.id)}>
          <div><label htmlFor="name">Store name</label><input id="name" name="name" defaultValue={store.name} required /></div>
          <div><label htmlFor="notice_name">Name used in texts</label><input id="notice_name" name="notice_name" defaultValue={store.notice_name} maxLength={40} required />
            <p className="muted">No firearm words. Phone carriers filter them.</p></div>
          <div><label htmlFor="phone">Store phone</label><input id="phone" name="phone" defaultValue={store.phone ?? ""} /></div>
          <div><label htmlFor="ffl_ship_to">Ship-to details for sellers</label><textarea id="ffl_ship_to" name="ffl_ship_to" rows={4} defaultValue={store.ffl_ship_to} /></div>
          <div className="two">
            <div><label htmlFor="fee">Transfer fee ($)</label><input id="fee" name="fee" type="number" min="0" step="0.01" defaultValue={(store.transfer_fee_cents / 100).toFixed(2)} /></div>
            <div><label htmlFor="free_days">Free storage days</label><input id="free_days" name="free_days" type="number" min="0" max="365" defaultValue={store.free_storage_days} /></div>
          </div>
          <div><label htmlFor="timezone">Time zone</label>
            <select id="timezone" name="timezone" defaultValue={store.timezone}>
              {["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"].map((z) => <option key={z}>{z}</option>)}
            </select></div>
          <fieldset className="card"><legend>Pickup start times (24-hour, comma separated; blank = closed)</legend>
            {DAYS.map((d) => (
              <div key={d} className="row" style={{ marginBottom: 6 }}>
                <label htmlFor={`h_${d}`} style={{ width: 48 }}>{d}</label>
                <input id={`h_${d}`} name={`h_${d}`} defaultValue={(store.pickup_hours[d] ?? []).join(", ")} style={{ flex: 1 }} />
              </div>
            ))}
          </fieldset>
          <button type="submit">Save settings</button>
        </form>

        <BookSection store={store} role={role} msg={sp.book_msg} error={sp.book_error} />
        <DemoSection store={store} role={role} error={sp.demo_error} textsConnected={smsIsConnected()}
          demos={ctx.stores.filter((x) => x.store.is_demo).map((x) => ({ id: x.store.id, name: x.store.name }))} />
      </main>
    </>
  );
}
