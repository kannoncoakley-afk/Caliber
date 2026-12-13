"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { allow, clientIp } from "@/lib/ratelimit";
import { recordSecurityEvent } from "@/lib/audit";
import { ACTIVE_COOKIE, sessionAal, totpCode } from "@/lib/security";
import { RESET_COOKIE, RESET_PATH, resetRedirect, resetTokenValid } from "@/lib/reset";
import { emailNotSent, newPasswordMessage, resetEmailMessage, signUpMessage } from "@/lib/auth-messages";

/** Only same-site paths, never "//host" or full URLs. */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : "/dashboard";
}

const withNext = (next: string) => (next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : "");

// Supabase refuses passwords over 72 bytes (the limit of the way it stores them).
const tooLong = (password: string) => Buffer.byteLength(password, "utf8") > 72;
const TOO_LONG = "Use a password of 72 characters or fewer.";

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
  if (tooLong(password)) back(TOO_LONG, next);
  if (!(await allow(`signup:ip:${await clientIp()}`, 5, 3600))) back("Too many new accounts from this connection. Try again in an hour.", next);
  const db = await supabaseServer();
  const { error } = await db.auth.signUp({
    email: String(form.get("email")),
    password,
    options: { emailRedirectTo: `${env.siteUrl()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) {
    if (emailNotSent(error)) console.error("sign-up email not sent: is a custom email server (SMTP) set up in Supabase?", error.code, error.message);
    back(signUpMessage(error), next);
  }
  // Supabase answers the same way when the email already has an account, so say what to do then too.
  back("Check your email for a link to confirm your account (look in spam too), then sign in. Already have an account? Sign in, or use Forgot your password.", next);
}

const forgot = (msg: string): never => redirect(`/login/forgot?error=${encodeURIComponent(msg)}`);
const LINK_ENDED = "Your reset link has expired. Ask for a new one below.";

/** Emails a link to choose a new password. Says the same whether or not an account uses the address. */
export async function sendPasswordReset(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) forgot("Enter the email you sign in with.");
  if (!(await allow(`reset:ip:${await clientIp()}`, 10, 3600)) || !(await allow(`reset:email:${email}`, 3, 3600))) {
    forgot("Too many reset emails. Use the newest one, or wait an hour and try again.");
  }
  const db = await supabaseServer();
  const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: resetRedirect(env.siteUrl()) });
  if (error) {
    console.error("password reset email not sent", error.code, error.message);
    forgot(resetEmailMessage(error));
  }
  redirect("/login/forgot?sent=1");
}

/** From the Security page: the same link, to the signed-in person's own email. */
export async function emailPasswordLink() {
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user?.email) redirect("/login");
  const back = (msg: string): never => redirect(`/dashboard/security?msg=${encodeURIComponent(msg)}`);
  if (!(await allow(`reset:email:${user.email.toLowerCase()}`, 3, 3600))) back("You've asked for 3 links in the last hour. Use the newest email, or wait an hour.");
  const { error } = await db.auth.resetPasswordForEmail(user.email, { redirectTo: resetRedirect(env.siteUrl()) });
  if (error) {
    console.error("password link not sent", error.code, error.message);
    back(resetEmailMessage(error));
  }
  back(`We emailed a link to ${user.email}. Open it in this browser within an hour to choose a new password.`);
}

/**
 * Saves the new password, only for someone who came from a reset link in this browser
 * (see lib/reset). With two-step sign-in, the code comes first: Supabase won't change the
 * password of such an account without it. Then every other session is signed out.
 */
export async function setNewPassword(form: FormData) {
  const fail = (msg: string): never => redirect(`${RESET_PATH}?error=${encodeURIComponent(msg)}`);
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  const jar = await cookies();
  if (!user || !resetTokenValid(env.serviceRoleKey(), jar.get(RESET_COOKIE)?.value, user.id)) forgot(LINK_ENDED);
  const password = String(form.get("password") ?? "");
  if (password.length < 12) fail("Use a password of at least 12 characters.");
  if (tooLong(password)) fail(TOO_LONG);
  if (password !== String(form.get("password2") ?? "")) fail("The two passwords don't match. Type the same new password in both boxes.");
  if (!(await allow(`reset-save:${user!.id}`, 10, 900))) fail("Too many tries. Wait 15 minutes, then try again.");
  const { data: { session } } = await db.auth.getSession();
  const factors = (user!.factors ?? []).filter((f) => f.factor_type === "totp" && f.status === "verified");
  if (factors.length > 0 && sessionAal(session?.access_token) !== "aal2") {
    const code = totpCode(form.get("code"));
    if (!code) fail("Enter the 6-digit code from your authenticator app.");
    if (!(await allow(`two-step:${user!.id}`, 5, 300))) fail("Too many tries. Wait 5 minutes, then try again.");
    let verified = false;
    for (const f of factors) {
      const { data, error } = await db.auth.mfa.challengeAndVerify({ factorId: f.id, code: code! });
      if (!error) {
        verified = true;
        await recordSecurityEvent(data?.access_token, "two_step_ok");
        break;
      }
    }
    if (!verified) {
      await recordSecurityEvent(session?.access_token, "two_step_failed");
      fail("That code didn't work. Use the newest code, and check the time on your phone is set automatically.");
    }
  }
  const { error } = await db.auth.updateUser({ password });
  if (error) {
    if (error.code !== "same_password" && error.code !== "weak_password") console.error("password not changed", error.code, error.message);
    fail(newPasswordMessage(error));
  }
  jar.delete({ name: RESET_COOKIE, path: "/login" });
  // Whoever else had the old password loses their sessions too.
  const { error: othersError } = await db.auth.signOut({ scope: "others" });
  if (othersError) console.error("other sessions not signed out", othersError.message);
  redirect(`/dashboard/security?msg=${encodeURIComponent("Your new password is saved. You're signed in here and signed out everywhere else.")}`);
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
