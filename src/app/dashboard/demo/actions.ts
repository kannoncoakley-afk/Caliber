"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { accountContext, staffContext } from "@/lib/staff";
import { DEMO_DEFAULT_NAME, demoNoticeName } from "@/lib/demo";
import { fillDemoStore } from "@/lib/demo-store";
import { TERMS_VERSION } from "@/lib/legal";
import type { Store } from "@/lib/types";

const NEEDS_UPDATE = "Demo stores need database update 0005. In Supabase, open SQL Editor, run the file supabase/migrations/0005_demo_stores.sql, then try again.";

/** Where to go back to with a message: the setup page, or a store's settings. */
function back(from: "setup" | { store: string }, error: string): never {
  const msg = encodeURIComponent(error);
  redirect(from === "setup" ? `/setup?error=${msg}` : `/dashboard/settings?store=${from.store}&demo_error=${msg}#demo`);
}

/**
 * Makes a demo store filled with sample data and opens its desk. Anyone signed in can make
 * up to 3, from the setup page or from Settings. The demo store never sends texts or emails.
 */
export async function makeDemoStore(from: "setup" | { store: string }, form: FormData) {
  const { db, user, hasTwoStep, aal } = await accountContext();
  if (hasTwoStep && aal !== "aal2") redirect("/login/verify");
  if (form.get("terms") !== "on") back(from, "Accept the Terms of Service and Privacy Policy to make a demo store.");
  const name = String(form.get("name") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const storeName = name.length >= 2 ? name : DEMO_DEFAULT_NAME;
  const { data: id, error } = await db.rpc("create_demo_store", {
    p_name: storeName, p_notice_name: demoNoticeName(storeName), p_terms_version: TERMS_VERSION,
  });
  if (error || !id) {
    back(from, error?.code === "PGRST202" || error?.message.includes("create_demo_store") ? NEEDS_UPDATE
      : error?.message.includes("3 demo stores") ? "You already have 3 demo stores. Delete one in its Settings first."
      : "Couldn't make the demo store. Try again.");
  }
  const { data: store } = await db.from("stores").select("*").eq("id", id).single<Store>();
  const problem = store ? await fillDemoStore(db, store, user.id) : "Couldn't open the new demo store.";
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard?store=${id}&msg=${encodeURIComponent(problem
    ? `Demo store made, but ${problem.charAt(0).toLowerCase()}${problem.slice(1)} Use Refill in Settings to try again.`
    : "Your demo store is ready. Everything in it is made up, and it never sends texts or emails.")}`);
}

async function demoOwner(storeId: string) {
  const ctx = await staffContext(storeId);
  if (ctx.store.id !== storeId || !ctx.store.is_demo || ctx.role !== "owner") back({ store: ctx.store.id }, "Only the owner of a demo store can refill or delete it.");
  return ctx;
}

/** Empties a demo store and fills it again with sample data dated from today. */
export async function refillDemoStore(storeId: string) {
  const ctx = await demoOwner(storeId);
  const { error } = await ctx.db.rpc("clear_demo_store", { p_store: storeId });
  if (error) back({ store: storeId }, "Couldn't empty the demo store. Try again.");
  const problem = await fillDemoStore(ctx.db, ctx.store, ctx.user.id);
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard?store=${storeId}&msg=${encodeURIComponent(problem ?? "Fresh sample data is in, dated from today.")}`);
}

/** Deletes a demo store and everything in it. Needs the confirm box ticked. */
export async function deleteDemoStore(storeId: string, form: FormData) {
  const ctx = await demoOwner(storeId);
  if (form.get("confirm") !== "on") back({ store: storeId }, "Tick the box to confirm, then press Delete.");
  const { error } = await ctx.db.rpc("delete_demo_store", { p_store: storeId });
  if (error) back({ store: storeId }, "Couldn't delete the demo store. Try again.");
  revalidatePath("/dashboard", "layout");
  const next = ctx.stores.find((x) => x.store.id !== storeId);
  redirect(next ? `/dashboard?store=${next.store.id}&msg=${encodeURIComponent(`Demo store "${ctx.store.name}" deleted.`)}` : "/setup");
}
