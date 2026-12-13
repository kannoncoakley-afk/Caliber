import { contactEmail } from "@/lib/legal";

/** "Need help? Email Caliber support at …", once CONTACT_EMAIL is set in Vercel. Staff pages only: customers ask their store. */
export function SupportLine({ lead = "Need help?" }: { lead?: string }) {
  const email = contactEmail();
  if (!email) return null;
  return (
    <p className="muted">
      {lead} Email Caliber support at <a href={`mailto:${email}?subject=${encodeURIComponent("Caliber help")}`}>{email}</a>.
    </p>
  );
}
