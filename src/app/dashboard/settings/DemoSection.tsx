import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { DbUpdateNotice } from "@/components/DbUpdateNotice";
import { Update4Notice } from "@/components/Update4Notice";
import { hasUpdate4, hasUpdate5, type Role, type Store } from "@/lib/types";
import { DEMO_DEFAULT_NAME } from "@/lib/demo";
import { deleteDemoStore, makeDemoStore, refillDemoStore } from "@/app/dashboard/demo/actions";

/**
 * Settings section for demo stores. In a real store: make one. In a demo store: its owner
 * can refill it with fresh sample data or delete it.
 */
export function DemoSection({ store, role, demos, error, textsConnected }: {
  store: Store; role: Role; demos: { id: string; name: string }[]; error?: string; textsConnected: boolean;
}) {
  return (
    <section id="demo" className="card stack tight">
      <h2>{store.is_demo ? "This is a demo store" : "Demo store"}</h2>
      {error && <p className="err" role="alert">{error}</p>}
      {!hasUpdate4(store) ? <Update4Notice what="Demo stores" />
      : !hasUpdate5(store) ? <DbUpdateNotice what="Demo stores" update="0005" file="0005_demo_stores.sql" />
      : store.is_demo ? (role !== "owner" ? <p className="muted">Only the owner of this demo store can refill or delete it.</p> : (
        <>
          <p>Everything here is sample data, and this store never sends texts or emails. Showing it to a shop? Put their name in Store name and Name used in texts above, so they see their own name.</p>
          {!textsConnected && (
            <p className="muted">The sample history shows texts as sent, the way it looks once automatic texts are connected. They aren&apos;t connected yet, so for now staff send updates with Copy message.</p>
          )}
          <form action={refillDemoStore.bind(null, store.id)} className="stack">
            <p>Refill replaces every order, service ticket and stock item with fresh sample data dated from today. Settings and team stay.</p>
            <div><SubmitButton className="alt" busy="Refilling…">Refill with fresh sample data</SubmitButton></div>
          </form>
          <form action={deleteDemoStore.bind(null, store.id)} className="stack">
            <label className="check"><input type="checkbox" name="confirm" required />
              <span>Delete {store.name} and everything in it. This can&apos;t be undone.</span></label>
            <div><SubmitButton className="alt" busy="Deleting…">Delete demo store</SubmitButton></div>
          </form>
        </>
      )) : (
        <>
          <p>Make a separate store full of sample orders, service tickets and stock, for training staff or showing Caliber to someone. It never sends texts or emails, and {store.name} isn&apos;t touched.</p>
          <form action={makeDemoStore.bind(null, { store: store.id })} className="stack">
            <div><label htmlFor="demo_name">Demo store name</label>
              <input id="demo_name" name="name" maxLength={120} placeholder={DEMO_DEFAULT_NAME} />
              <p className="muted">You can change it later in the demo store&apos;s Settings.</p></div>
            <label className="check"><input type="checkbox" name="terms" required />
              <span>I agree to the <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link> for the demo store.</span></label>
            <div><SubmitButton busy="Making the demo store…">Make a demo store</SubmitButton></div>
          </form>
          <p className="muted">
            {demos.length > 0 && <>Your demo stores: {demos.map((d, i) => (
              <span key={d.id}>{i > 0 ? ", " : ""}<Link href={`/dashboard?store=${d.id}`}>{d.name}</Link></span>
            ))}. </>}
            You can have up to 3 at a time. Refill or delete one in its own Settings.
          </p>
        </>
      )}
    </section>
  );
}
