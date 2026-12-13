import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { SubmitButton } from "@/components/SubmitButton";
import { SupportLine } from "@/components/SupportLine";
import { RESET_MINUTES } from "@/lib/reset";
import { sendPasswordReset } from "../actions";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPassword({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const { error, sent } = await searchParams;
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Reset your password</h1>
        {error && <p className="err" role="alert">{error}</p>}
        {sent && !error ? (
          <div className="card stack tight" role="status">
            <p><b>Check your email.</b> If a Caliber account uses that address, we sent it a link to choose a new password.</p>
            <p className="muted">Open the link on this device, in this browser, within {RESET_MINUTES === 60 ? "an hour" : `${RESET_MINUTES} minutes`}. Nothing after a few minutes? Look in spam, then ask again.</p>
          </div>
        ) : (
          <form className="stack card" action={sendPasswordReset}>
            <p className="muted">Type the email you sign in with. We&apos;ll email you a link to choose a new password.</p>
            <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" maxLength={320} required autoFocus /></div>
            <div><SubmitButton busy="Sending…">Email me a reset link</SubmitButton></div>
          </form>
        )}
        <p><Link href="/login">Back to sign in</Link></p>
        <SupportLine />
      </main>
    </>
  );
}
