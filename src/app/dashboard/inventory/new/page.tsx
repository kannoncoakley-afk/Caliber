import Link from "next/link";
import type { Metadata } from "next";
import { staffContext } from "@/lib/staff";
import { localDate } from "@/lib/dates";
import { hasUpdate4, hasUpdate6 } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { Update4Notice } from "@/components/Update4Notice";
import { createItem } from "../actions";
import { ItemFields, NotBoundBook } from "../ItemFields";

export const metadata: Metadata = { title: "Add item" };

export default async function NewItem({ searchParams }: { searchParams: Promise<{ store?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { store } = ctx;
  return (
    <>
      <StaffHeader ctx={ctx} current="inventory" />
      <main className="narrow" style={{ maxWidth: 720 }}>
        <p><Link href={`/dashboard/inventory?store=${store.id}`}>← Inventory</Link></p>
        <h1>Add item</h1>
        {!hasUpdate4(store) ? <Update4Notice what="Inventory" /> : (
          <>
            {sp.error && <p className="err" role="alert">{sp.error}</p>}
            <form className="stack card" action={createItem.bind(null, store.id)}>
              <ItemFields today={localDate(store.timezone)} withQuantity />
              <NotBoundBook bookOn={hasUpdate6(store) && !!store.book_enabled} adding />
              <button type="submit">Add item</button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
