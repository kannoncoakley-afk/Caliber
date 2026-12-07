/**
 * Text consent. Customers get texts only after they opt in, and the exact words they
 * agreed to are saved with the order. Carriers check this wording when they approve a
 * store's texting, so change it here only: every page and record uses these functions.
 */
export type SmsConsentSource = "booking_page" | "tracking_page" | "staff" | "legacy_notice";

const DETAILS =
  "Message frequency varies, usually 3 to 5 texts per order. Msg & data rates may apply. " +
  "Reply HELP for help or STOP to opt out.";
const NOT_REQUIRED = "Agreeing is not required to book.";

/** The checkbox label and the small print shown under it. */
export function smsDisclosure(storeName: string, where: "booking" | "tracking" = "booking") {
  return {
    label: `Text me updates about this order from ${storeName}.`,
    details: where === "booking" ? `${DETAILS} ${NOT_REQUIRED}` : DETAILS,
  };
}

/** The exact words saved with a customer's own opt-in. */
export function smsConsentText(storeName: string, where: "booking" | "tracking" = "booking"): string {
  const d = smsDisclosure(storeName, where);
  return `${d.label} ${d.details}`;
}

/** Saved when staff record that a customer agreed in person or by phone. */
export function staffConsentText(storeName: string): string {
  return `Customer told ${storeName} staff they agree to texts about this order. ${DETAILS}`;
}

export interface SmsState { sms_consent: boolean; sms_opted_out_at: string | null }

/** A customer may be texted only after opting in, and not after opting out. */
export function canText(t: SmsState): boolean {
  return t.sms_consent === true && !t.sms_opted_out_at;
}

/** Columns that record a new opt-in. Clears any earlier opt-out. */
export function optIn(source: SmsConsentSource, text: string, now = new Date()) {
  return {
    sms_consent: true,
    sms_consent_at: now.toISOString(),
    sms_consent_source: source,
    sms_consent_text: text,
    sms_opted_out_at: null,
  };
}

/** Columns that record an opt-out. The opt-in record stays for the history. */
export function optOut(now = new Date()) {
  return { sms_opted_out_at: now.toISOString() };
}
