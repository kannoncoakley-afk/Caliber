import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * For an uptime monitor such as UptimeRobot: 200 when Caliber can reach its database, 503 when
 * it can't (or takes over 5 seconds). Says nothing else, and is never cached.
 */
export async function GET() {
  let ok = false;
  try {
    const { error } = await supabaseAdmin().from("stores").select("id").limit(1).abortSignal(AbortSignal.timeout(5000));
    ok = !error;
    if (error) console.error("health check: database", error.code, error.message);
  } catch (e) {
    console.error("health check failed", e);
  }
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
