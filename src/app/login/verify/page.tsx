import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { accountContext } from "@/lib/staff";
import { Logo } from "@/components/Logo";
import { SupportLine } from "@/components/SupportLine";
import { signOut, verifyTwoStep } from "../actions";

export const metadata: Metadata = { title: "Enter your code" };
export const dynamic = "force-dynamic";

export default async function VerifyTwoStep({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const { aal, hasTwoStep, user } = await accountContext();
  const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  if (!hasTwoStep || aal === "aal2") redirect(dest);
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Enter your code</h1>
        <p className="muted">Open your authenticator app and enter the 6-digit code for Caliber ({user.email}).</p>
        {error && <p className="err" role="alert">{error}</p>}
        <form className="stack card" action={verifyTwoStep}>
          <input type="hidden" name="next" value={dest} />
          <div><label htmlFor="code">6-digit code</label>
            <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 \-]{6,8}" maxLength={8} required autoFocus style={{ fontSize: 24, letterSpacing: ".2em", maxWidth: 220 }} /></div>
          <button type="submit">Verify and continue</button>
        </form>
        <p className="muted">Lost your phone? Ask your store owner to reset two-step sign-in for you. Owners: contact Caliber support.</p>
        <SupportLine lead="Owners:" />
        <form action={signOut}><button className="alt" type="submit">Sign out</button></form>
      </main>
    </>
  );
}
