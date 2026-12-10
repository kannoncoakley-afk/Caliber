import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { DbUpdateNotice } from "@/components/DbUpdateNotice";
import { hasUpdate6, type Role, type Store } from "@/lib/types";
import { saveBookSettings } from "@/app/dashboard/book/actions";

/** Settings: make Caliber the store's A&D bound book. The owner decides. */
export function BookSection({ store, role, msg, error }: { store: Store; role: Role; msg?: string; error?: string }) {
  const owner = role === "owner";
  const on = !!store.book_enabled;
  return (
    <section id="book" className="card stack tight">
      <h2>Bound book (A&amp;D record)</h2>
      {msg && <p className="panel" role="status">{msg}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {!hasUpdate6(store) ? <DbUpdateNotice what="The bound book" update="0006" file="0006_bound_book.sql" /> : (
        <>
          <p>
            {on ? <>Caliber is {store.name}&apos;s bound book{store.book_started_at ? ` since ${new Intl.DateTimeFormat("en-US", { timeZone: store.timezone, dateStyle: "long" }).format(new Date(store.book_started_at))}` : ""}. </>
              : <>Caliber can be your acquisition and disposition record, kept electronically under ATF Ruling 2016-1. </>}
            Lines are never deleted, corrections keep the original, and the book prints in ATF&apos;s layout whenever you&apos;re asked. <Link href={`/dashboard/book?store=${store.id}`}>Open the book</Link>
          </p>
          {on && (
            <p className="muted">Firearms still on hand in your old book? <Link href={`/dashboard/import?store=${store.id}`}>Bring them forward from a file</Link>, or log them one at a time.</p>
          )}
          {!on && (
            <div className="panel note">
              <p><b>Before you switch</b></p>
              <ul className="steps">
                <li>All your A&amp;D records go electronic: sales, transfers, repairs kept overnight and NFA items. Don&apos;t keep some in a paper book and some here.</li>
                <li>Close out your old book: for each firearm still on hand, write &ldquo;Transferred to electronic record&rdquo; and the date as its disposition, then bring it forward here. Bring them all forward at once from a spreadsheet or another program&apos;s export with Import (it prints the close-out list for you), or one at a time with the log form. Keep the old book: it&apos;s still part of your records.</li>
                <li>Download a copy each day you&apos;re open (Bound book, then Download a copy) and keep it at the store.</li>
                <li>You remain responsible to ATF for your records. Have your attorney or your ATF Industry Operations Investigator look over the setup before you rely on it.</li>
              </ul>
            </div>
          )}
          {owner ? (
            <form action={saveBookSettings.bind(null, store.id)} className="stack">
              <label className="check"><input type="checkbox" name="book_enabled" defaultChecked={on} /> Caliber is our bound book</label>
              {!on && <label className="check"><input type="checkbox" name="understand" /> I&apos;ve read the points above</label>}
              <label className="check"><input type="checkbox" name="numbered_4473" defaultChecked={!!store.book_numbered_4473} />
                We number our Forms 4473 and file them in that order (a sale may then cite the 4473 number instead of the buyer&apos;s address)</label>
              <div style={{ maxWidth: 360 }}><label htmlFor="license_number">License number (printed on the book)</label>
                <input id="license_number" name="license_number" defaultValue={store.license_number ?? ""} placeholder="1-23-456-78-9A-12345" maxLength={30} autoComplete="off" spellCheck={false} /></div>
              {on && <p className="muted">Turning the book off keeps every line. They can still be viewed, printed and downloaded.</p>}
              <div><SubmitButton busy="Saving…">Save bound book settings</SubmitButton></div>
            </form>
          ) : <p className="muted">Only the owner can change these settings.</p>}
        </>
      )}
    </section>
  );
}
