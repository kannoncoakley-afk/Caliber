/**
 * Spots the usual mistakes with the server's Supabase secret key (SUPABASE_SERVICE_ROLE_KEY).
 * Customer pages (booking, transfer and repair status) read the database with it and staff
 * pages don't, so a wrong key breaks only the customer side: customers see "page not found"
 * while the desk looks fine. Returns the problem in plain words, or null if the key looks right.
 * Never puts any part of the key in the message.
 */
export function serverKeyProblem(key: string | undefined, supabaseUrl: string | undefined): string | null {
  const k = (key ?? "").trim();
  if (!k) return "SUPABASE_SERVICE_ROLE_KEY isn't set.";
  if (/^bearer\s/i.test(k)) return "SUPABASE_SERVICE_ROLE_KEY starts with the word Bearer. Save the key on its own.";
  if (/^["'`]|["'`]$/.test(k)) return "SUPABASE_SERVICE_ROLE_KEY has quotation marks around it. Save the key on its own.";
  if (k.startsWith("sb_publishable_")) return "SUPABASE_SERVICE_ROLE_KEY holds the publishable key, which is the public one. It needs the secret key.";
  if (k.startsWith("sb_secret_")) return null;
  const claims = jwtClaims(k);
  if (!claims) return "SUPABASE_SERVICE_ROLE_KEY doesn't look like a Supabase key.";
  if (claims.role === "anon") return "SUPABASE_SERVICE_ROLE_KEY holds the anon key, which is the public one. It needs the service_role key.";
  if (claims.role !== "service_role") return "SUPABASE_SERVICE_ROLE_KEY isn't the service_role key.";
  const ref = projectRef(supabaseUrl);
  if (ref && typeof claims.ref === "string" && claims.ref !== ref) {
    return "SUPABASE_SERVICE_ROLE_KEY is from a different Supabase project than NEXT_PUBLIC_SUPABASE_URL.";
  }
  return null;
}

/** The readable middle part of a legacy Supabase key (a JWT). The signature isn't checked: Supabase does that. */
function jwtClaims(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** "abcd" from https://abcd.supabase.co, or null for any other address. */
function projectRef(url: string | undefined): string | null {
  try {
    const host = new URL((url ?? "").trim()).hostname;
    return host.endsWith(".supabase.co") ? host.split(".")[0] : null;
  } catch {
    return null;
  }
}
