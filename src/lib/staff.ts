import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import type { Store } from "@/lib/types";

/** Signed-in staff member, their stores, and the store they are working in. RLS applies to `db`. */
export async function staffContext(storeId?: string) {
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: members } = await db.from("store_members").select("role, stores(*)").eq("user_id", user.id);
  const stores = (members ?? []).map((m) => ({ role: m.role as string, store: m.stores as unknown as Store }));
  if (stores.length === 0) redirect("/setup");
  const current = stores.find((s) => s.store.id === storeId) ?? stores[0];
  return { db, user, stores, store: current.store, role: current.role };
}
