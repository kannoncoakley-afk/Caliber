import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { LEGAL_UPDATED, contactEmail, legalName } from "@/lib/legal";

/** Shared frame for /terms, /privacy and /texting: header, title, effective date, contact. */
export function LegalPage({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const email = contactEmail();
  return (
    <>
      <header className="top"><Logo /><Link href="/">Home</Link></header>
      <main className="narrow legal">
        <h1>{title}</h1>
        <p className="muted">{note ? `${note} · ` : ""}Effective {LEGAL_UPDATED}</p>
        {children}
        <h2>Contact</h2>
        <p>
          {legalName()}.{" "}
          {email
            ? <>Email <a href={`mailto:${email}`}>{email}</a>.</>
            : <>Contact the store you deal with, and it will reach us.</>}
        </p>
      </main>
    </>
  );
}
