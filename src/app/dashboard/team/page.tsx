import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { Metadata } from "next";
import { z } from "zod";
import { staffContext } from "@/lib/staff";
import { sendEmail } from "@/lib/notify";
import { env } from "@/lib/env";
import { StaffHeader } from "@/components/StaffHeader";

export const metadata: Metadata = { title: "Team" };
export const dynamic = "force-dynamic";

const ROLES = { owner: "Owner", manager: "Manager", clerk: "Clerk" } as const;
type Role = keyof typeof ROLES;
const go = (store: string, msg: string): never => {
  revalidatePath("/dashboard/team");
  redirect(`/dashboard/team?store=${store}&msg=${encodeURIComponent(msg)}`);
};

async function invite(storeId: string, form: FormData) {
  "use server";
  const { db, store, user } = await staffContext(storeId);
  const v = z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(["owner", "manager", "clerk"]) })
    .safeParse({ email: form.get("email"), role: form.get("role") });
  if (!v.success) go(store.id, "Enter a valid email address.");
  const { email, role } = v.data!;
  const { data, error } = await db.from("store_invites")
    .insert({ store_id: store.id, email, role, created_by: user.id }).select("token").single();
  if (error || !data) go(store.id, "You can't send that invite. Managers can invite clerks only.");
  const link = `${env.siteUrl()}/invite/${data!.token}`;
  const sent = await sendEmail(email, `Join ${store.name} on Caliber`,
    `You've been invited to join ${store.name}'s transfer desk on Caliber as ${ROLES[role]}.\n\nAccept within 7 days: ${link}`);
  go(store.id, sent.ok ? `Invite emailed to ${email}.` : `Invite created. Email failed, so send this link yourself: ${link}`);
}

async function revoke(storeId: string, id: string) {
  "use server";
  const { db, store } = await staffContext(storeId);
  await db.from("store_invites").delete().eq("id", id).eq("store_id", store.id);
  go(store.id, "Invite cancelled.");
}

async function changeRole(storeId: string, userId: string, form: FormData) {
  "use server";
  const { db, store } = await staffContext(storeId);
  const role = String(form.get("role")) as Role;
  if (!(role in ROLES)) go(store.id, "Pick a role.");
  const { error, count } = await db.from("store_members").update({ role }, { count: "exact" }).eq("store_id", store.id).eq("user_id", userId);
  go(store.id, error ? (error.message.includes("owner") ? "A store needs at least one owner." : "Could not change the role.") : count ? "Role updated." : "Only owners can change roles.");
}

async function remove(storeId: string, userId: string) {
  "use server";
  const { db, store } = await staffContext(storeId);
  const { error, count } = await db.from("store_members").delete({ count: "exact" }).eq("store_id", store.id).eq("user_id", userId);
  go(store.id, error ? "A store needs at least one owner." : count ? "Removed from the store." : "Only owners can remove people.");
}

export default async function Team({ searchParams }: { searchParams: Promise<{ store?: string; msg?: string }> }) {
  const sp = await searchParams;
  const ctx = await staffContext(sp.store);
  const { db, store, role, user } = ctx;
  const { data: team } = await db.rpc("store_team", { p_store: store.id });
  const { data: invites } = await db.from("store_invites").select("id, email, role, expires_at, token")
    .eq("store_id", store.id).is("accepted_at", null).order("created_at", { ascending: false });
  const isOwner = role === "owner";
  const canInvite = role === "owner" || role === "manager";

  return (
    <>
      <StaffHeader ctx={ctx} current="team" />
      <main style={{ maxWidth: 760 }}>
        <h1>Team</h1>
        <p className="muted">{store.name}</p>
        {sp.msg && <p className="panel" role="status">{sp.msg}</p>}
        <p className="muted">Two-step sign-in status, last sign-ins and lost-phone resets are on the <Link href={`/dashboard/security?store=${store.id}`}>Security</Link> page.</p>

        <section className="card">
          <h2>People</h2>
          <table>
            <thead><tr><th>Email</th><th>Role</th>{isOwner && <th></th>}</tr></thead>
            <tbody>
              {(team ?? []).map((m: { user_id: string; email: string; role: Role }) => (
                <tr key={m.user_id}>
                  <td>{m.email}{m.user_id === user.id && <span className="muted"> (you)</span>}</td>
                  <td>{isOwner ? (
                    <form action={changeRole.bind(null, store.id, m.user_id)} className="row" style={{ flexWrap: "nowrap" }}>
                      <select name="role" defaultValue={m.role} aria-label={`Role for ${m.email}`} style={{ width: "auto" }}>
                        {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      <button className="alt" type="submit">Save</button>
                    </form>) : ROLES[m.role]}</td>
                  {isOwner && <td><form action={remove.bind(null, store.id, m.user_id)}><button className="alt" type="submit">Remove</button></form></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {canInvite && (
          <section className="card">
            <h2>Invite someone</h2>
            <form className="stack" action={invite.bind(null, store.id)}>
              <div className="two">
                <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" required /></div>
                <div><label htmlFor="role">Role</label>
                  <select id="role" name="role" defaultValue="clerk">
                    <option value="clerk">Clerk: run the desk</option>
                    {isOwner && <option value="manager">Manager: desk, settings, clerk invites</option>}
                    {isOwner && <option value="owner">Owner: everything</option>}
                  </select></div>
              </div>
              <button type="submit">Send invite</button>
            </form>
            {(invites ?? []).length > 0 && (
              <>
                <h3 style={{ marginTop: 20 }}>Waiting to accept</h3>
                <table><tbody>
                  {(invites ?? []).map((i) => (
                    <tr key={i.id}>
                      <td>{i.email}<div className="muted">{ROLES[i.role as Role]} · expires {new Date(i.expires_at).toLocaleDateString("en-US", { timeZone: store.timezone })}</div></td>
                      <td><form action={revoke.bind(null, store.id, i.id)}><button className="alt" type="submit">Cancel</button></form></td>
                    </tr>
                  ))}
                </tbody></table>
              </>
            )}
          </section>
        )}
      </main>
    </>
  );
}
