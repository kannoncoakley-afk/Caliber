"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/Logo";

/**
 * Shown in place of a page that hit an unexpected problem, such as a dropped connection to the
 * database. Caliber stops rather than show a list, report or bound book that's missing rows.
 */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const staff = usePathname()?.startsWith("/dashboard") ?? false;
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Something went wrong</h1>
        <p>
          Caliber couldn&apos;t finish loading this page. This is usually a brief connection problem, so try again in a
          moment. If you were saving something, check that it saved before you enter it again.
        </p>
        <div className="row">
          <button type="button" onClick={() => retry()}>Try again</button>
          {staff && <Link className="btn alt" href="/dashboard">Go to the desk</Link>}
        </div>
        {digest && (staff
          ? <p className="muted">If this keeps happening, tell Caliber support this code: {digest}</p>
          : <p className="muted">If this keeps happening, let the store know (code {digest}).</p>)}
      </main>
    </>
  );
}
