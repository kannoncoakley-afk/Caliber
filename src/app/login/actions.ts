"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

const back = (msg: string) => redirect(`/login?error=${encodeURIComponent(msg)}`);

export async function signIn(form: FormData) {
  const db = await supabaseServer();
  const { error } = await db.auth.signInWithPassword({ email: String(form.get("email")), password: String(form.get("password")) });
  if (error) back("Email or password is wrong.");
  redirect("/dashboard");
}

export async function signUp(form: FormData) {
  const password = String(form.get("password"));
  if (password.length < 12) back("Use a password of at least 12 characters.");
  const db = await supabaseServer();
  const { error } = await db.auth.signUp({ email: String(form.get("email")), password });
  if (error) back(error.message);
  redirect("/login?error=" + encodeURIComponent("Check your email to confirm your account, then sign in."));
}

export async function signOut() {
  const db = await supabaseServer();
  await db.auth.signOut();
  redirect("/login");
}
