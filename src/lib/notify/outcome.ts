/**
 * What staff are told after Caliber tries to reach a customer, and how the desk explains
 * which channels are switched on. Nothing here sends anything.
 */
export type Channel = "sms" | "email";

/**
 * One channel's result. `skipped` means nothing left the building, because the channel
 * isn't connected yet or (`demo`) the store is a demo store, and the notice is recorded as
 * "not sent" rather than "sent".
 */
export interface Delivery { channel: Channel; ok: boolean; skipped?: boolean; demo?: boolean; error?: string }

/** A notice attempt: each channel's result and the words that were (or would have been) sent. */
export interface NoticeAttempt { results: Delivery[]; body: string }

/** Recorded as the reason on notices a demo store didn't send. */
export const DEMO_NOT_SENT = "Demo store";

/** A demo store never sends: each channel that would have been used comes back skipped. */
export function demoDeliveries(to: { phone: string | null; email: string | null }): Delivery[] {
  const skip = (channel: Channel): Delivery => ({ channel, ok: false, skipped: true, demo: true, error: DEMO_NOT_SENT });
  return [...(to.phone ? [skip("sms")] : []), ...(to.email ? [skip("email")] : [])];
}

const WORD: Record<Channel, string> = { sms: "text", email: "email" };
const words = (cs: Channel[]) => cs.map((c) => WORD[c]).join(" and ");

/**
 * The sentence staff see after a notice: who was reached and how, or why nobody was and
 * what to do instead. `name` is the customer's name. In a demo store it quotes the message
 * the customer would have received.
 */
export function noticeOutcome(name: string, { results, body }: NoticeAttempt): string {
  if (results.length === 0) return `${name} has no text opt-in or email, so give them a call.`;
  if (results.every((r) => r.demo)) {
    return `Demo store, so nothing was sent. ${name} would get this by ${words(results.map((r) => r.channel))}: “${body}”`;
  }
  const sent = results.filter((r) => r.ok).map((r) => r.channel);
  const failed = results.filter((r) => !r.ok && !r.skipped).map((r) => r.channel);
  const skipped = results.filter((r) => !r.ok && r.skipped).map((r) => r.channel);
  if (sent.length) return `${name} was notified by ${words(sent)}.${failed.length ? ` The ${words(failed)} didn't go through.` : ""}`;
  const why: string[] = [];
  if (skipped.length) {
    why.push(skipped.length > 1 ? "texts and email aren't connected yet" : skipped[0] === "sms" ? "texts aren't connected yet" : "email isn't connected yet");
  }
  if (failed.length) why.push(`the ${words(failed)} didn't go through`);
  const reason = why.join(" and ");
  return `${reason[0].toUpperCase()}${reason.slice(1)}, so ${name} wasn't notified. Use Copy message on their order to send it yourself, or call them.`;
}

/** How a recorded notice is labelled in the desk's message list ("" when it went out). */
export function noticeStatusLabel(n: { channel: string; status: string; error?: string | null }): string {
  if (n.status === "sent") return "";
  if (n.status === "skipped" && n.error === DEMO_NOT_SENT) return "not sent: demo store";
  if (n.status === "skipped") return n.channel === "sms" ? "not sent: texts aren't connected yet" : "not sent: email isn't connected yet";
  return "not delivered";
}

/** A note for the desk while automatic texts or emails are off; null once both are on. */
export function connectionNote(sms: boolean, email: boolean): string | null {
  if (sms && email) return null;
  if (!sms && !email) {
    return "Automatic texts and emails to customers aren't turned on yet, so Caliber can't notify customers for you. To send an update yourself, open an order and use Copy message.";
  }
  if (!sms) return "Automatic texts aren't turned on yet. Customers with an email address still get updates by email. For the rest, open their order and use Copy message.";
  return "Automatic emails aren't turned on yet. Customers who agreed to texts still get texts. For the rest, open their order and use Copy message.";
}
