import Link from "next/link";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { TICKET_CATEGORIES, TICKET_CATEGORY_LABEL } from "@/lib/tickets";
import { hasUpdate4, hasUpdate6 } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { createTicket } from "../actions";

export const metadata: Metadata = { title: "New ticket" };

export default async function NewTicket({ searchParams }: { searchParams: Promise<{ store?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store } = ctx;
  const { data: team } = await db.rpc("store_team", { p_store: store.id });
  const today = localDate(store.timezone);
  const bookOn = hasUpdate6(store) && !!store.book_enabled;
  return (
    <>
      <StaffHeader ctx={ctx} current="tickets" />
      <main className="narrow" style={{ maxWidth: 720 }}>
        <p><Link href={`/dashboard/tickets?store=${store.id}`}>← Tickets</Link></p>
        <h1>New service ticket</h1>
        {!hasUpdate4(store) ? <Update4Notice what="Service tickets" /> : (
          <>
            {sp.error && <p className="err" role="alert">{sp.error}</p>}
            <form className="stack card" action={createTicket.bind(null, store.id)}>
              <div className="two">
                <div><label htmlFor="name">Customer name</label><input id="name" name="name" required maxLength={120} /></div>
                <div><label htmlFor="phone">Mobile number</label><input id="phone" name="phone" inputMode="tel" required /></div>
              </div>
              <div><label htmlFor="email">Email (optional)</label><input id="email" name="email" type="email" /></div>
              <div className="two">
                <div><label htmlFor="category">Kind of work</label>
                  <select id="category" name="category" defaultValue="repair">
                    {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{TICKET_CATEGORY_LABEL[c]}</option>)}
                  </select></div>
                <div><label htmlFor="item">Item</label><input id="item" name="item" required maxLength={200} placeholder="Make, model, type" /></div>
              </div>
              <div className="two">
                <div><label htmlFor="serial">Serial number</label><input id="serial" name="serial" maxLength={60} autoComplete="off" /></div>
                <div><label htmlFor="estimate">Estimate ($, optional)</label><input id="estimate" name="estimate" inputMode="decimal" /></div>
              </div>
              <label className="check"><input type="checkbox" name="is_firearm" defaultChecked />It&apos;s a firearm (not just a part or optic)</label>
              {!bookOn && <label className="check"><input type="checkbox" name="logged_in_book" />Already logged in the A&amp;D bound book</label>}
              <p className="fine">{bookOn
                ? "A firearm that stays overnight goes in the bound book: the ticket gives you a button that fills in most of the line. It goes back only to the person who left it."
                : "A firearm that stays overnight goes in your A&D bound book. It goes back only to the person who left it."}</p>
              <div><label htmlFor="work">Work requested</label><textarea id="work" name="work" rows={3} required maxLength={2000} placeholder="What the customer asked for, and anything they mentioned" /></div>
              <div className="two">
                <div><label htmlFor="promised_on">Promised by</label><input id="promised_on" name="promised_on" type="date" min={today} /></div>
                <div><label htmlFor="assigned_to">Assigned to</label>
                  <select id="assigned_to" name="assigned_to" defaultValue="">
                    <option value="">Nobody yet</option>
                    {((team ?? []) as { user_id: string; email: string }[]).map((m) => <option key={m.user_id} value={m.user_id}>{m.email}</option>)}
                  </select></div>
              </div>
              <div className="consent">
                <label className="check"><input type="checkbox" name="sms_ok" />Customer agreed to get texts about this service order</label>
                <p className="fine">Ask first, and check this only if they said yes. They can reply STOP anytime.</p>
              </div>
              <label className="check"><input type="checkbox" name="notify" defaultChecked />Send a drop-off receipt now (text if they agreed, email if given)</label>
              <button type="submit">Open ticket</button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
