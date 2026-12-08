/**
 * Customer notice wording. Carrier rules restrict firearm content in texts, so
 * NO template may include the make, model, type or any firearm word. Notices
 * name the store and the order number only; details live behind the link.
 * tests/templates.test.ts enforces this.
 */
export type NoticeTemplate =
  | "booked" | "arrived" | "scheduled" | "reminder" | "completed"
  | "ticket_received" | "ticket_ready" | "ticket_reminder";

export interface NoticeContext {
  storeName: string;
  number: number;
  link: string;
  when?: string;
  freeDays?: number;
}

export function renderNotice(t: NoticeTemplate, c: NoticeContext): string {
  const ref = `order #${c.number}`;
  const service = `service order #${c.number}`;
  switch (t) {
    case "booked":
      return `${c.storeName}: We got your ${ref}. Send the seller our shipping details: ${c.link}. We'll message you when it arrives.`;
    case "arrived":
      return `${c.storeName}: Your ${ref} is ready for pickup. Pick a time: ${c.link}. Bring a valid photo ID.`;
    case "scheduled":
      return `${c.storeName}: Pickup for ${ref} is set for ${c.when}. Bring a valid photo ID. Details: ${c.link}`;
    case "reminder":
      return `${c.storeName}: Reminder, ${ref} is ready for pickup${c.freeDays ? ` (free storage for ${c.freeDays} days)` : ""}. Book a time: ${c.link}`;
    case "completed":
      return `${c.storeName}: Thanks! Your ${ref} is complete.`;
    case "ticket_received":
      return `${c.storeName}: We have your ${service}. We'll message you when it's ready. Status: ${c.link}`;
    case "ticket_ready":
      return `${c.storeName}: Your ${service} is ready for pickup. Bring a valid photo ID. Details: ${c.link}`;
    case "ticket_reminder":
      return `${c.storeName}: Reminder, your ${service} is ready for pickup. Details: ${c.link}`;
  }
}

/** Words that must never appear in a notice. */
export const BLOCKED_WORDS = [
  "gun", "firearm", "rifle", "pistol", "handgun", "shotgun", "revolver", "ammo", "ammunition",
  "caliber", "glock", "ruger", "sig", "remington", "henry", "smith", "springfield", "savage", "marlin",
];
