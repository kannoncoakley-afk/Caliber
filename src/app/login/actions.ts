"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { allow, clientIp } from "@/lib/ratelimit";
import { recordSecurityEvent } from "@/lib/audit";
import { ACTIVE_COOKIE, totpCode } from "@/lib/security";

/** Only same-site paths, never "//host" or full URLs. */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : "/dashboard";
}

const withNext = (next: string) => (next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : "");

function back(msg: string, next: string): never {
  redirect(`/login?error=${encodeURIComponent(msg)}${withNext(next)}`);
}

export async function signIn(form: FormData) {
  const next = safeNext(form.get("next"));
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  // Slow down password guessing: per computer and per account.
  const ip = await clientIp();
  if (!(await allow(`signin:ip:${ip}`, 30, 900)) || !(await allow(`signin:email:${email}`, 10, 900))) {
    back("Too many sign-in attempts. Wait 15 minutes, then try again.", next);
  }
  const db = await supabaseServer();
  const { data, error } = await db.auth.signInWithPassword({ email, password: String(form.get("password")) });
  if (error) {
    if (error.code === "email_not_confirmed") back("Confirm your email first: open the link Supabase sent you (check spam), then sign in.", next);
    if (error.code === "invalid_credentials") back("Email or password is wrong. New here? Type your email and password, then click Create account.", next);
    back(`Sign-in failed: ${error.message}`, next);
  }
  (await cookies()).delete(ACTIVE_COOKIE);
  await recordSecurityEvent(data.session?.access_token, "sign_in");
  const twoStep = (data.user?.factors ?? []).some((f) => f.status === "verified");
  redirect(twoStep ? `/login/verify?next=${encodeURIComponent(next)}` : next);
}

export async function signUp(form: FormData) {
  const next = safeNext(form.get("next"));
  const password = String(form.get("password"));
  if (password.length < 12) back("Use a password of at least 12 characters.", next);
  if (!(await allow(`signup:ip:${await clientIp()}`, 5, 3600))) back("Too many new accounts from this connection. Try again in an hour.", next);
  const db = await supabaseServer();
  const { error } = await db.auth.signUp({
    email: String(form.get("email")),
    password,
    options: { emailRedirectTo: `${env.siteUrl()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) back(error.message, next);
  back("Check your email to confirm your account, then sign in.", next);
}

/** Second sign-in step: the 6-digit code from the person's authenticator app. */
export async function verifyTwoStep(form: FormData) {
  const next = safeNext(form.get("next"));
  const fail = (msg: string): never => redirect(`/login/verify?error=${encodeURIComponent(msg)}${withNext(next)}`);
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const code = totpCode(form.get("code"));
  if (!code) fail("Enter the 6-digit code from your authenticator app.");
  if (!(await allow(`two-step:${user.id}`, 5, 300))) fail("Too many tries. Wait 5 minutes, then try again.");
  const factors = (user.factors ?? []).filter((f) => f.factor_type === "totp" && f.status === "verified");
  if (factors.length === 0) redirect(next);
  // Someone with a backup authenticator may use either app's code.
  for (const f of factors) {
    const { data, error } = await db.auth.mfa.challengeAndVerify({ factorId: f.id, code: code! });
    if (!error) {
      await recordSecurityEvent(data?.access_token, "two_step_ok");
      redirect(next);
    }
  }
  const { data: { session } } = await db.auth.getSession();
  await recordSecurityEvent(session?.access_token, "two_step_failed");
  fail("That code didn't work. Use the newest code, and check the time on your phone is set automatically.");
}

export async function signOut() {
  const db = await supabaseServer();
  await db.auth.signOut();
  (await cookies()).delete(ACTIVE_COOKIE);
  redirect("/login");
}

/** Auto sign-out after the store's idle time. Called by the browser (see IdleGuard). */
export async function signOutIdle(minutes: number) {
  const db = await supabaseServer();
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    await recordSecurityEvent(session.access_token, "idle_sign_out");
    await db.auth.signOut();
  }
  (await cookies()).delete(ACTIVE_COOKIE);
  const m = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0;
  redirect(`/login?error=${encodeURIComponent(m ? `Signed out after ${m} minutes without activity. Sign in again to continue.` : "Signed out. Sign in again to continue.")}`);
}
