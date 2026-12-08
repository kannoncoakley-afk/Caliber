function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  /**
   * The site's public address, for links in texts, emails, invites and the booking link:
   * NEXT_PUBLIC_SITE_URL if set, else Vercel's production domain (the shortest custom domain,
   * or the vercel.app one; Vercel always provides it), else this computer for development.
   */
  siteUrl: () => {
    const set = process.env.NEXT_PUBLIC_SITE_URL?.trim();
    if (set) return set.replace(/\/+$/, "");
    const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
    return vercel ? `https://${vercel}` : "http://localhost:3000";
  },
  // Keep only https://xxxx.supabase.co, even if a path like /rest/v1/ was pasted.
  supabaseUrl: () => {
    const raw = need("NEXT_PUBLIC_SUPABASE_URL").trim();
    try { return new URL(raw).origin; } catch { throw new Error("NEXT_PUBLIC_SUPABASE_URL must look like https://xxxx.supabase.co"); }
  },
  // Trimmed: a key pasted with a stray space or line break still works.
  supabaseAnonKey: () => need("NEXT_PUBLIC_SUPABASE_ANON_KEY").trim(),
  serviceRoleKey: () => need("SUPABASE_SERVICE_ROLE_KEY").trim(),
};
