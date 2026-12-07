function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  siteUrl: () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").trim().replace(/\/+$/, ""),
  // Keep only https://xxxx.supabase.co, even if a path like /rest/v1/ was pasted.
  supabaseUrl: () => {
    const raw = need("NEXT_PUBLIC_SUPABASE_URL").trim();
    try { return new URL(raw).origin; } catch { throw new Error("NEXT_PUBLIC_SUPABASE_URL must look like https://xxxx.supabase.co"); }
  },
  supabaseAnonKey: () => need("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => need("SUPABASE_SERVICE_ROLE_KEY"),
};
