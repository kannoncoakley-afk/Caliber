/**
 * Customer notice wording. Carrier rules restrict firearm content in texts, so
 * NO template may include the make, model, type or any firearm word. Notices
 * name the store and the order number only; details live behind the link.
 * tests/templates.test.ts enforces this.
 */
export type NoticeTemplate = "booked" | "arrived" | "scheduled" | "reminder" | "completed";

export interface NoticeContext {
  storeName: string;
  number: number;
  link: string;
  when?: string;
  freeDays?: number;
}

export function renderNotice(t: NoticeTemplate, c: NoticeContext): string {
  const ref = `order #${c.number}`;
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
  }
}

/** Words that must never appear in a notice. */
export const BLOCKED_WORDS = [
  "gun", "firearm", "rifle", "pistol", "handgun", "shotgun", "revolver", "ammo", "ammunition",
  "caliber", "glock", "ruger", "sig", "remington", "henry", "smith", "springfield", "savage", "marlin",
];
