"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";

/** Only same-site paths, never "//host" or full URLs. */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : "/dashboard";
}

function back(msg: string, next: string): never {
  const n = next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : "";
  redirect(`/login?error=${encodeURIComponent(msg)}${n}`);
}

export async function signIn(form: FormData) {
  const next = safeNext(form.get("next"));
  const db = await supabaseServer();
  const { error } = await db.auth.signInWithPassword({ email: String(form.get("email")), password: String(form.get("password")) });
  if (error) {
    if (error.code === "email_not_confirmed") back("Confirm your email first: open the link Supabase sent you (check spam), then sign in.", next);
    if (error.code === "invalid_credentials") back("Email or password is wrong. New here? Type your email and password, then click Create account.", next);
    back(`Sign-in failed: ${error.message}`, next);
  }
  redirect(next);
}

export async function signUp(form: FormData) {
  const next = safeNext(form.get("next"));
  const password = String(form.get("password"));
  if (password.length < 12) back("Use a password of at least 12 characters.", next);
  const db = await supabaseServer();
  const { error } = await db.auth.signUp({
    email: String(form.get("email")),
    password,
    options: { emailRedirectTo: `${env.siteUrl()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) back(error.message, next);
  back("Check your email to confirm your account, then sign in.", next);
}

export async function signOut() {
  const db = await supabaseServer();
  await db.auth.signOut();
  redirect("/login");
}
