import { env } from "@/lib/env";

/** The store's public booking page, where customers book a transfer. */
export const bookingLink = (store: { slug: string }) => `${env.siteUrl()}/s/${encodeURIComponent(store.slug)}`;

/** A staff invite. It only works for someone signed in with the email address it was sent to. */
export const inviteLink = (token: string) => `${env.siteUrl()}/invite/${encodeURIComponent(token)}`;

/**
 * Opens the phone's own texting app with the number and message filled in, for staff who
 * send updates themselves. The "?&body=" form works on both iPhone and Android.
 */
export const textMessageHref = (phone: string, body: string) => `sms:${phone}?&body=${encodeURIComponent(body)}`;
