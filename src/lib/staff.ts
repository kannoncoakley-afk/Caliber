import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { sessionAal } from "@/lib/security";
import type { Role, Store } from "@/lib/types";
import { ReadError } from "@/lib/supabase/paged";

/**
 * The signed-in person and their two-step sign-in state, with no store check.
 * For the sign-in code page and the security page. RLS applies to `db`.
 */
export async function accountContext() {
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  // getUser() just checked this session's token with Supabase; read its assurance level.
  const { data: { session } } = await db.auth.getSession();
  const aal = sessionAal(session?.access_token);
  const factors = (user.factors ?? []).filter((f) => f.factor_type === "totp" && f.status === "verified");
  return { db, user, aal, factors, hasTwoStep: factors.length > 0, accessToken: session?.access_token ?? null };
}

/**
 * Signed-in staff member, their stores, and the store they are working in. RLS applies to `db`.
 * Someone with two-step sign-in must enter a code before any store opens. A store that
 * requires two-step stays hidden from staff who have not set it up (the database hides it),
 * so they are sent to set it up.
 */
export async function staffContext(storeId?: string) {
  const acct = await accountContext();
  const { db, user, aal, hasTwoStep } = acct;
  if (hasTwoStep && aal !== "aal2") redirect("/login/verify");
  const { data: members, error: membersError } = await db.from("store_members").select("store_id, role, stores(*)").eq("user_id", user.id);
  // A failed lookup isn't "no stores": that would send an owner off to set up a second store.
  if (membersError) throw new ReadError();
  const all = (members ?? []).map((m) => ({ id: m.store_id as string, role: m.role as Role, store: m.stores as unknown as Store | null }));
  if (all.length === 0) redirect("/setup");
  // Real stores first, so a store's desk opens by default rather than a demo store's.
  const stores = all.filter((s): s is { id: string; role: Role; store: Store } => s.store !== null)
    .sort((a, b) => Number(a.store.is_demo === true) - Number(b.store.is_demo === true));
  const locked = all.filter((s) => s.store === null).map((s) => s.id);
  if (stores.length === 0 || (storeId && locked.includes(storeId))) redirect("/dashboard/security?need=two-step");
  const current = stores.find((s) => s.store.id === storeId) ?? stores[0];
  return { ...acct, stores, store: current.store, role: current.role, lockedStores: locked.length };
}

export type StaffContext = Awaited<ReturnType<typeof staffContext>>;

export const canManage = (role: Role) => role === "owner" || role === "manager";
