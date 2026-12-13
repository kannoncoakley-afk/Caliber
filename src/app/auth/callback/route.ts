import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { ACTIVE_COOKIE } from "@/lib/security";
import { RESET_COOKIE, RESET_MINUTES, RESET_PATH, makeResetToken } from "@/lib/reset";

/** Landing page for links in Supabase emails (confirm account, reset password). Signs the person in. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const raw = url.searchParams.get("next") ?? "/dashboard";
  const next = raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : "/dashboard";
  const reset = next === RESET_PATH;
  // Supabase sends people back with error_code when a link has expired or was already used.
  const linkError = url.searchParams.get("error_code") ?? url.searchParams.get("error");
  if (code && !linkError) {
    const db = await supabaseServer();
    const { data, error } = await db.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      const jar = await cookies();
      // A fresh sign-in: an old auto sign-out timer must not sign them straight back out.
      jar.delete(ACTIVE_COOKIE);
      if (reset) {
        jar.set(RESET_COOKIE, makeResetToken(env.serviceRoleKey(), data.user.id), {
          httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/login", maxAge: RESET_MINUTES * 60,
        });
      }
      return NextResponse.redirect(new URL(next, url.origin));
    }
  }
  if (reset) {
    const msg = "That reset link didn't work. Each link works once, within an hour, in the browser where you asked for it. Ask for a new one below.";
    return NextResponse.redirect(new URL(`/login/forgot?error=${encodeURIComponent(msg)}`, url.origin));
  }
  // A confirm link opened in another browser still confirms the email (Supabase did that before
  // sending them here); it just can't sign them in on this one.
  const msg = linkError
    ? "That link has expired or was already used. Try signing in. If your account isn't confirmed yet, type your email and password and click Create account for a new link."
    : "Your email is confirmed. Sign in below.";
  return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, url.origin));
}
