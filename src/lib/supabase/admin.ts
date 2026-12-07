import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Service-role client. Bypasses row-level security, so it is used ONLY by the
 * public booking and tracking pages, which validate every input and always
 * filter by store and by unguessable token.
 */
export function supabaseAdmin() {
  return createClient(env.supabaseUrl(), env.serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
