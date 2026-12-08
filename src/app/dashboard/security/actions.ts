"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { accountContext, staffContext } from "@/lib/staff";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { recordSecurityEvent } from "@/lib/audit";
import { allow } from "@/lib/ratelimit";
import { IDLE_CHOICES, qrDataUrl, totpCode } from "@/lib/security";

export type StartState = { factorId: string; qr: string; secret: string } | { error: string } | null;
export type ConfirmState = { error: string } | null;

const go = (msg: string, store?: string): never => {
  revalidatePath("/dashboard/security");
  redirect(`/dashboard/security?${store ? `store=${store}&` : ""}msg=${encodeURIComponent(msg)}`);
};

/** Step 1: create an authenticator for this person and return its QR code. */
export async function startTwoStep(_prev: StartState, form: FormData): Promise<StartState> {
  const { db, aal, hasTwoStep } = await accountContext();
  if (hasTwoStep && aal !== "aal2") return { error: "Sign out and back in with your current code first." };
  // Clear any setup that was started and never finished.
  const { data: list } = await db.auth.mfa.listFactors();
  for (const f of list?.all ?? []) {
    if (f.status === "unverified") await db.auth.mfa.unenroll({ factorId: f.id });
  }
  const label = String(form.get("name") ?? "").replace(/[^\p{L}\p{N} '._-]/gu, "").trim().slice(0, 40) || "Authenticator app";
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const { data, error } = await db.auth.mfa.enroll({ factorType: "totp", issuer: "Caliber", friendlyName: `${label} (${stamp})` });
  if (error || !data) {
    console.error("two-step enroll failed", error?.message);
    return { error: "Could not start setup. In Supabase, check Authentication > Multi-Factor has TOTP turned on, then try again." };
  }
  return { factorId: data.id, qr: qrDataUrl(data.totp.qr_code), secret: data.totp.secret };
}

/** Step 2: the person types the code their app shows; this turns two-step on. */
export async function confirmTwoStep(_prev: ConfirmState, form: FormData): Promise<ConfirmState> {
  const { db, user } = await accountContext();
  const code = totpCode(form.get("code"));
  if (!code) return { error: "Enter the 6-digit code your app shows." };
  if (!(await allow(`two-step-setup:${user.id}`, 10, 600))) return { error: "Too many tries. Wait 10 minutes, then start again." };
  const { data, error } = await db.auth.mfa.challengeAndVerify({ factorId: String(form.get("factorId") ?? ""), code });
  if (error) return { error: "That code didn't match. Wait for the next code and try again. Check the time on your phone is set automatically." };
  await recordSecurityEvent(data?.access_token, "two_step_added");
  go("Two-step sign-in is on. From now on you'll enter a code from your app when you sign in.");
  return null;
}

export async function removeTwoStep(factorId: string) {
  const { db, aal, factors, accessToken } = await accountContext();
  if (aal !== "aal2") go("Sign out and back in with your code first.");
  const { data: mine } = await db.rpc("my_memberships");
  const required = ((mine ?? []) as { require_mfa: boolean }[]).some((m) => m.require_mfa);
  if (required && factors.length <= 1) {
    go("Your store requires two-step sign-in, so it can't be turned off. To change phones, add the new phone first, then remove the old one.");
  }
  const { error } = await db.auth.mfa.unenroll({ factorId });
  if (error) go("Could not remove it. Sign out, sign back in with your code, and try again.");
  await recordSecurityEvent(accessToken, "two_step_removed");
  go(factors.length > 1 ? "Authenticator removed." : "Two-step sign-in is off for your account.");
}

/** Owner only: require two-step, auto sign-out time, and the delayed-check rule. */
export async function saveSafety(storeId: string, form: FormData) {
  const { db, store } = await staffContext(storeId);
  const minutes = Number(form.get("idle"));
  if (!(IDLE_CHOICES as readonly number[]).includes(minutes)) go("Pick an auto sign-out time from the list.", store.id);
  const { error } = await db.rpc("set_store_safety", {
    p_store: store.id,
    p_require_mfa: form.get("require_mfa") === "on",
    p_idle_minutes: minutes,
    p_allow_default_proceed: form.get("delayed") === "release",
  });
  if (error) {
    go(error.message.includes("yourself first") ? "Turn on two-step sign-in for yourself first, then you can require it for everyone."
      : error.message.includes("owner") ? "Only the store owner can change safety settings." : "Could not save. Try again.", store.id);
  }
  go("Safety settings saved.", store.id);
}

/** Owner only: clear a staff member's authenticator (lost or replaced phone). */
export async function resetTwoStep(storeId: string, userId: string) {
  const { db, store } = await staffContext(storeId);
  const { data: email, error } = await db.rpc("begin_two_step_reset", { p_store: store.id, p_user: userId });
  if (error) go("You can reset two-step only for staff (not owners) who work only at your stores, and you need two-step on yourself.", store.id);
  const admin = supabaseAdmin();
  const { data, error: listError } = await admin.auth.admin.mfa.listFactors({ userId });
  if (listError) go("Could not reach Supabase. Try again.", store.id);
  for (const f of data?.factors ?? []) await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId });
  go(`Two-step sign-in was reset for ${email}. They'll set it up again the next time they sign in.`, store.id);
}
