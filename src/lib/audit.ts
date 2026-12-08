import "server-only";
import { headers } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { describeDevice } from "@/lib/security";
import { clientIp } from "@/lib/ratelimit";

export type SecurityEvent = "sign_in" | "two_step_ok" | "two_step_failed" | "two_step_added" | "two_step_removed" | "idle_sign_out";

/**
 * Writes a sign-in or two-step event to the activity log of each of the person's stores,
 * with their IP address and browser. Uses the session's own token. Never throws: a
 * sign-in must not fail because the log could not be written (or before update 0004).
 */
export async function recordSecurityEvent(accessToken: string | null | undefined, event: SecurityEvent): Promise<void> {
  if (!accessToken) return;
  try {
    const h = await headers();
    const db = createClient(env.supabaseUrl(), env.supabaseAnonKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    const { error } = await db.rpc("record_security_event", {
      p_event: event, p_ip: await clientIp(), p_device: describeDevice(h.get("user-agent")),
    });
    if (error && error.code !== "PGRST202") console.error("security event not recorded", error.message);
  } catch (e) {
    console.error("security event not recorded", e);
  }
}
