"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";

const back = (msg: string) => redirect(`/login?error=${encodeURIComponent(msg)}`);

export async function signIn(form: FormData) {
  const db = await supabaseServer();
  const { error } = await db.auth.signInWithPassword({ email: String(form.get("email")), password: String(form.get("password")) });
  if (error) {
    if (error.code === "email_not_confirmed") back("Confirm your email first: open the link Supabase sent you (check spam), then sign in.");
    if (error.code === "invalid_credentials") back("Email or password is wrong. New here? Type your email and password, then click Create account.");
    back(`Sign-in failed: ${error.message}`);
  }
  redirect("/dashboard");
}

export async function signUp(form: FormData) {
  const password = String(form.get("password"));
  if (password.length < 12) back("Use a password of at least 12 characters.");
  const db = await supabaseServer();
  const { error } = await db.auth.signUp({
    email: String(form.get("email")),
    password,
    options: { emailRedirectTo: `${env.siteUrl()}/auth/callback` },
  });
  if (error) back(error.message);
  redirect("/login?error=" + encodeURIComponent("Check your email to confirm your account, then sign in."));
}

export async function signOut() {
  const db = await supabaseServer();
  await db.auth.signOut();
  redirect("/login");
}
