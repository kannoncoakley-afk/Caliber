import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { serverKeyProblem } from "@/lib/supabase/keys";

/**
 * Whether customers can open this store's pages (booking, transfer and repair status).
 * Reads the store the same way the booking page does, with the server's secret key.
 * Returns the problem in plain words, or null when customer pages work. Never throws.
 */
export async function customerPagesProblem(slug: string): Promise<string | null> {
  const keyProblem = serverKeyProblem(process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (keyProblem) return keyProblem;
  try {
    const { data, error } = await supabaseAdmin().from("stores").select("id").eq("slug", slug).maybeSingle();
    if (error) return `Supabase turned down the key saved as SUPABASE_SERVICE_ROLE_KEY (${error.message}).`;
    if (!data) return "The key saved as SUPABASE_SERVICE_ROLE_KEY can't see this store. It may be a public key, or one from another Supabase project.";
    return null;
  } catch (e) {
    return `The server couldn't reach Supabase (${e instanceof Error ? e.message : String(e)}).`;
  }
}
