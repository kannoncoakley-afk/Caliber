import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { accountContext } from "@/lib/staff";
import { IDLE_CHOICES, idleLabel } from "@/lib/security";
import { TERMS_VERSION } from "@/lib/legal";
import { hasUpdate4, type Role, type Store } from "@/lib/types";
import { StaffHeader } from "@/components/StaffHeader";
import { TwoStepSetup } from "@/components/TwoStepSetup";
import { Update4Notice } from "@/components/Update4Notice";
import { Logo } from "@/components/Logo";
import { SubmitButton } from "@/components/SubmitButton";
import { emailPasswordLink, signOut } from "@/app/login/actions";
import { removeTwoStep, resetTwoStep, saveSafety } from "./actions";

export const metadata: Metadata = { title: "Security" };
export const dynamic = "force-dynamic";

type TeamRow = { user_id: string; email: string; role: Role; has_two_step: boolean; last_sign_in_at: string | null };

export default async function Security({ searchParams }: { searchParams: Promise<{ store?: string; msg?: string; need?: string }> }) {
  const sp = await searchParams;
  const acct = await accountContext();
  const { db, user, aal, factors, hasTwoStep } = acct;
  if (hasTwoStep && aal !== "aal2") redirect("/login/verify?next=/dashboard/security");
  const { data: members } = await db.from("store_members").select("store_id, role, stores(*)").eq("user_id", user.id);
  const all = (members ?? []).map((m) => ({ id: m.store_id as string, role: m.role as Role, store: m.stores as unknown as Store | null }));
  const open = all.filter((m): m is { id: string; role: Role; store: Store } => m.store !== null);
  const { data: mine } = await db.rpc("my_memberships");
  const locked = ((mine ?? []) as { store_id: string; store_name: string; require_mfa: boolean }[])
    .filter((m) => !open.some((o) => o.id === m.store_id));
  const current = open.find((m) => m.store.id === sp.store) ?? open[0];
  const store = current?.store;
  const role = current?.role;
  const v4 = store ? hasUpdate4(store) : false;
  const isOwner = role === "owner";
  const { data: teamData } = store && v4 && (role === "owner" || role === "manager")
    ? await db.rpc("store_team_safety", { p_store: store.id }) : { data: null };
  const team = (teamData ?? []) as TeamRow[];
  // Owners may reset a lost phone for staff who work only at their stores (checked again on reset).
  const resettable = store && isOwner && hasTwoStep
    ? await Promise.all(team.filter((m) => m.has_two_step && m.user_id !== user.id).map(async (m) =>
        (await db.rpc("can_reset_two_step", { p_store: store.id, p_user: m.user_id })).data === true ? m.user_id : null))
    : [];
  const tz = store?.timezone ?? "America/Chicago";
  const when = (iso: string | null) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "Never";

  const checks = store ? [
    { ok: hasTwoStep, label: "Two-step sign-in is on for your account" },
    { ok: !!store.require_mfa, label: "Two-step sign-in is required for everyone at the store" },
    { ok: (store.idle_timeout_minutes ?? 0) > 0, label: "Auto sign-out is on for shared counter computers" },
    ...(team.length ? [{ ok: team.every((m) => m.has_two_step), label: "Everyone on the team has two-step sign-in" }] : []),
    { ok: store.terms_version === TERMS_VERSION, label: "Caliber's current Terms are accepted" },
  ] : [];
  const done = checks.filter((c) => c.ok).length;

  return (
    <>
      {current ? <StaffHeader ctx={{ store: current.store, stores: open, role: current.role, lockedStores: locked.length }} current="security" />
        : <header className="top"><Logo /><form action={signOut}><button className="alt" type="submit">Sign out</button></form></header>}
      <main style={{ maxWidth: 820 }}>
        <h1>Security</h1>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        {locked.length > 0 && !hasTwoStep && (
          <p className="panel" role="alert">
            <b>{locked.map((l) => l.store_name).join(", ")} {locked.length === 1 ? "requires" : "require"} two-step sign-in.</b>{" "}
            Set it up below to open {locked.length === 1 ? "that store" : "those stores"}. It takes about two minutes and needs your phone.
          </p>
        )}

        {checks.length > 0 && (
          <section className="card">
            <h2>Safety checklist: {done} of {checks.length} done</h2>
            <ul className="checklist">
              {checks.map((c) => <li key={c.label} className={c.ok ? "ok" : "todo"}>{c.label}</li>)}
            </ul>
          </section>
        )}

        <section className="card stack">
          <h2>Your two-step sign-in</h2>
          <p className="muted">With two-step sign-in, a stolen password is not enough: signing in also needs the code from your phone. Caliber will never ask you for your password or a code by phone, text or email.</p>
          {hasTwoStep ? (
            <>
              <p><b>On.</b> You enter a code from your app each time you sign in.</p>
              <table>
                <thead><tr><th>Authenticator</th><th>Added</th><th></th></tr></thead>
                <tbody>
                  {factors.map((f) => (
                    <tr key={f.id}>
                      <td>{f.friendly_name ?? "Authenticator app"}</td>
                      <td>{when(f.created_at)}</td>
                      <td><form action={removeTwoStep.bind(null, f.id)}><button className="alt" type="submit">Remove</button></form></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <details>
                <summary>Add a backup phone</summary>
                <p className="muted">A second phone (or a password manager) keeps you able to sign in if you lose the first one.</p>
                <TwoStepSetup backup />
              </details>
            </>
          ) : <TwoStepSetup />}
        </section>

        <section className="card stack tight">
          <h2>Your password</h2>
          <p className="muted">To change it, Caliber emails a link to {user.email}. Open it in this browser within an hour{hasTwoStep ? ", with your authenticator app ready" : ""}. Forgot it? Use Forgot your password on the sign-in page.</p>
          <form action={emailPasswordLink}><SubmitButton className="alt" busy="Sending…">Email me a link to change it</SubmitButton></form>
        </section>

        {store && !v4 && <Update4Notice what="Store safety rules and team sign-in status" />}

        {store && v4 && (
          <section className="card">
            <h2>Store safety rules</h2>
            <p className="muted">{store.name}. {isOwner ? "Only owners can change these." : "Only the owner can change these."}</p>
            <form className="stack" action={saveSafety.bind(null, store.id)}>
              <fieldset disabled={!isOwner} className="plain stack">
                <label className="check"><input type="checkbox" name="require_mfa" defaultChecked={store.require_mfa} />
                  <span>Require two-step sign-in for everyone at this store</span></label>
                <p className="fine">Staff who haven&apos;t set it up are asked to the next time they open Caliber, and they can&apos;t see store data until they do. {isOwner && !hasTwoStep && "Turn it on for yourself first."}</p>
                <div><label htmlFor="idle">Auto sign-out after no activity</label>
                  <select id="idle" name="idle" defaultValue={String(store.idle_timeout_minutes ?? 0)} style={{ maxWidth: 260 }}>
                    {IDLE_CHOICES.map((m) => <option key={m} value={m}>{idleLabel(m)}</option>)}
                  </select>
                  <p className="fine" style={{ marginLeft: 0 }}>Recommended for shared counter computers: 15 or 30 minutes.</p></div>
                <fieldset className="plain">
                  <legend>Delayed background checks</legend>
                  <label className="check"><input type="radio" name="delayed" value="wait" defaultChecked={!store.allow_default_proceed} />
                    <span>Wait for a proceed before every transfer (safest)</span></label>
                  <label className="check"><input type="radio" name="delayed" value="release" defaultChecked={!!store.allow_default_proceed} />
                    <span>Allow release on the transfer date NICS gives, if no answer came (within 30 days of the check)</span></label>
                </fieldset>
                {isOwner && <div><button type="submit">Save safety rules</button></div>}
              </fieldset>
            </form>
          </section>
        )}

        {store && v4 && team.length > 0 && (
          <section className="card">
            <h2>Team sign-in</h2>
            <div className="scroll">
              <table>
                <thead><tr><th>Person</th><th>Role</th><th>Two-step</th><th>Last sign-in</th>{isOwner && <th></th>}</tr></thead>
                <tbody>
                  {team.map((m) => (
                    <tr key={m.user_id}>
                      <td>{m.email}{m.user_id === user.id && <span className="muted"> (you)</span>}</td>
                      <td>{m.role[0].toUpperCase() + m.role.slice(1)}</td>
                      <td>{m.has_two_step ? <span className="pill done">On</span> : <span className="pill late">Off</span>}</td>
                      <td>{when(m.last_sign_in_at)}</td>
                      {isOwner && <td>{resettable.includes(m.user_id) && (
                        <form action={resetTwoStep.bind(null, store.id, m.user_id)}>
                          <button className="alt" type="submit" title="For a lost or replaced phone">Reset two-step</button>
                        </form>)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">Lost phone? Reset it here and the person sets up the new phone at their next sign-in. Owners who lose their phone: contact Caliber support. Remove people from the <Link href={`/dashboard/team?store=${store.id}`}>Team</Link> page the day they leave.</p>
          </section>
        )}

        <section className="card">
          <h2>Good habits</h2>
          <ul className="legal">
            <li>Give everyone their own account. Never share a sign-in, so the activity log shows who did what.</li>
            <li>Use a long, unique password for Caliber. A password manager makes this easy.</li>
            <li>Lock or sign out of the counter computer when you step away, and keep it updated.</li>
            <li>Remove people the day they leave, and check the Activity page now and then for anything unexpected.</li>
            <li>Never give a code from your authenticator app to anyone, even someone who says they&apos;re from Caliber.</li>
          </ul>
        </section>
      </main>
    </>
  );
}
