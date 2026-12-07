import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";
import { Logo } from "@/components/Logo";

export const metadata: Metadata = { title: "Join a store", robots: { index: false } };

async function accept(token: string) {
  "use server";
  const db = await supabaseServer();
  const { data, error } = await db.rpc("accept_invite", { p_token: token });
  if (error) redirect(`/invite/${token}?error=${encodeURIComponent(error.message.includes("different email")
    ? "This invite was sent to a different email. Sign in with that email."
    : "This invite has expired or was already used. Ask for a new one.")}`);
  redirect(`/dashboard?store=${data}`);
}

export default async function Invite({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  if (!/^[0-9a-f]{48}$/.test(token)) redirect("/");
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  const back = encodeURIComponent(`/invite/${token}`);
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>You're invited to a store on Caliber</h1>
        {error && <p className="err" role="alert">{error}</p>}
        {user ? (
          <form className="card stack" action={accept.bind(null, token)}>
            <p>Signed in as <b>{user.email}</b>. Accept to join the store's transfer desk.</p>
            <button type="submit">Accept invite</button>
          </form>
        ) : (
          <div className="card">
            <p>Sign in, or create an account with the email address this invite was sent to.</p>
            <Link className="btn" href={`/login?next=${back}`}>Sign in or create account</Link>
          </div>
        )}
      </main>
    </>
  );
}
