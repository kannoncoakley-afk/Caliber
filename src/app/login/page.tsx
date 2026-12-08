import type { Metadata } from "next";
import { signIn, signUp } from "./actions";
import { Logo } from "@/components/Logo";

export const metadata: Metadata = { title: "Sign in" };

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  return (
    <>
      <header className="top"><Logo /></header>
      <main className="narrow">
        <h1>Staff sign in</h1>
        {error && <p className="err" role="alert">{error}</p>}
        <form className="stack card">
          <input type="hidden" name="next" value={next ?? "/dashboard"} />
          <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" required /></div>
          <div><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required /></div>
          <div className="row">
            <button formAction={signIn}>Sign in</button>
            <button className="alt" formAction={signUp}>Create account</button>
          </div>
          <p className="muted">Each person gets their own account. After you sign in, turn on two-step sign-in under Security.</p>
        </form>
      </main>
    </>
  );
}
