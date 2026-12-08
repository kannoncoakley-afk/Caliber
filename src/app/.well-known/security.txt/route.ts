import { contactEmail } from "@/lib/legal";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/** How security researchers reach us (RFC 9116). Served once CONTACT_EMAIL is set. */
export function GET() {
  const email = contactEmail();
  if (!email) return new Response("Not found\n", { status: 404 });
  const expires = new Date(Date.now() + 365 * 86_400_000).toISOString();
  const body = [
    `Contact: mailto:${email}`,
    `Expires: ${expires}`,
    "Preferred-Languages: en",
    `Canonical: ${env.siteUrl()}/.well-known/security.txt`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=86400" } });
}
