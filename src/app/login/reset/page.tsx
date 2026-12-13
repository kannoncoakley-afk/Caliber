import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { sessionAal } from "@/lib/security";
import { RESET_COOKIE, resetTokenValid } from "@/lib/reset";
import { Logo } from "@/components/Logo";
import { SubmitButton } from "@/components/SubmitButton";
import { SupportLine } from "@/components/SupportLine";
import { setNewPassword } from "../actions";

export const metadata: Metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

/** Reached only from a reset link (see lib/reset). Asks for the authenticator code first when the account has two-step sign-in. */
export default async function ResetPassword({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  const token = (await cookies()).get(RESET_COOKIE)?.value;
  if (!user || !resetTokenValid(env.serviceRoleKey(), token, user.id)) {
    redirect(`/login/forgot?error=${encodeURIComponent("Your reset link has expired. Ask for a new one below.")}`);
  }
  const { data: { session } } = await db.auth.getSession();
  const twoStep = (user.factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
  const needsCode = twoStep && sessionAal(session?.access_token) !== "aal2";
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Choose a new password</h1>
        <p className="muted">For {user.email}. Use at least 12 characters; a password manager can make and remember one for you. Saving signs you out on your other devices.</p>
        {error && <p className="err" role="alert">{error}</p>}
        <form className="stack card" action={setNewPassword}>
          {/* For password managers: which account this new password belongs to. */}
          <input type="email" name="username" autoComplete="username" value={user.email ?? ""} readOnly hidden />
          {needsCode && (
            <div><label htmlFor="code">6-digit code from your authenticator app</label>
              <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 \-]{6,8}" maxLength={8} required autoFocus
                style={{ fontSize: 24, letterSpacing: ".2em", maxWidth: 220 }} />
              <p className="fine" style={{ marginLeft: 0 }}>Your account has two-step sign-in, so changing the password takes a code too.</p></div>
          )}
          <div><label htmlFor="password">New password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} required autoFocus={!needsCode} /></div>
          <div><label htmlFor="password2">New password again</label>
            <input id="password2" name="password2" type="password" autoComplete="new-password" minLength={12} maxLength={72} required /></div>
          <div><SubmitButton busy="Saving…">Save new password</SubmitButton></div>
        </form>
        {needsCode && <p className="muted">Lost your phone too? Ask your store owner to reset two-step sign-in for you first, then ask for a new reset link. Owners: contact Caliber support.</p>}
        <SupportLine />
      </main>
    </>
  );
}
