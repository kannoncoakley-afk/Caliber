/**
 * Versions and company details for the public legal pages (/terms, /privacy, /texting).
 * Bump TERMS_VERSION when the Terms change in substance: store owners are then asked
 * to accept the new version from the desk.
 */
export const TERMS_VERSION = "2026-12-08-pilot";
export const LEGAL_UPDATED = "December 8, 2026";

/** Company name shown on legal pages. Set LEGAL_NAME in Vercel once the LLC is formed. */
export const legalName = () => process.env.LEGAL_NAME?.trim() || "Caliber";

/** Public contact email for privacy and support questions. Set CONTACT_EMAIL in Vercel. */
export const contactEmail = () => process.env.CONTACT_EMAIL?.trim() || null;

/** How the legal pages name us: 'Caliber ("we")', or with the LLC name once it is set. */
export const whoWeAre = () => {
  const name = legalName();
  return name === "Caliber" ? 'Caliber ("we")' : `${name} ("Caliber", "we")`;
};
