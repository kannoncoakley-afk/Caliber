import "server-only";

export interface SendResult { ok: boolean; error?: string }

async function sendSms(to: string, body: string): Promise<SendResult> {
  const provider = process.env.NOTIFY_SMS_PROVIDER ?? "console";
  if (provider === "console") {
    console.info(`[sms to ${to}] ${body}`);
    return { ok: true };
  }
  if (provider === "webhook") {
    const url = process.env.SMS_WEBHOOK_URL;
    if (!url) return { ok: false, error: "SMS_WEBHOOK_URL not set" };
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.SMS_WEBHOOK_TOKEN ?? ""}` },
      body: JSON.stringify({ to, body }),
    });
    return res.ok ? { ok: true } : { ok: false, error: `SMS provider returned ${res.status}` };
  }
  return { ok: false, error: `Unknown SMS provider ${provider}` };
}

/** False until an email service is connected: with the default "console" setting, emails only go to the server log. */
export const emailIsConnected = () => (process.env.NOTIFY_EMAIL_PROVIDER ?? "console") !== "console";

export async function sendEmail(to: string, subject: string, body: string): Promise<SendResult> {
  const provider = process.env.NOTIFY_EMAIL_PROVIDER ?? "console";
  if (provider === "console") {
    console.info(`[email to ${to}] ${subject}\n${body}`);
    return { ok: true };
  }
  if (provider === "postmark") {
    const res = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        accept: "application/json", "content-type": "application/json",
        "X-Postmark-Server-Token": process.env.POSTMARK_SERVER_TOKEN ?? "",
      },
      body: JSON.stringify({ From: process.env.NOTIFY_FROM_EMAIL, To: to, Subject: subject, TextBody: body, MessageStream: "outbound" }),
    });
    return res.ok ? { ok: true } : { ok: false, error: `Postmark returned ${res.status}` };
  }
  return { ok: false, error: `Unknown email provider ${provider}` };
}

export interface Delivery { channel: "sms" | "email"; ok: boolean; error?: string }

/**
 * Sends a notice by text when `phone` is given (only for customers who opted in to texts)
 * and by email when an email is on file. Never throws.
 */
export async function deliver(opts: { phone: string | null; email: string | null; subject: string; body: string }): Promise<Delivery[]> {
  const out: Delivery[] = [];
  if (opts.phone) {
    try { out.push({ channel: "sms", ...(await sendSms(opts.phone, opts.body)) }); }
    catch (e) { out.push({ channel: "sms", ok: false, error: String(e) }); }
  }
  if (opts.email) {
    try { out.push({ channel: "email", ...(await sendEmail(opts.email, opts.subject, opts.body)) }); }
    catch (e) { out.push({ channel: "email", ok: false, error: String(e) }); }
  }
  return out;
}
