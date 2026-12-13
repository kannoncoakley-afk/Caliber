import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Password reset. Opening the emailed link signs the person in; this cookie then lets them
 * choose a new password without the old one, but only in that browser, only for that person,
 * and only for an hour. Without it, someone at a counter computer left signed in can't change
 * the password and lock its owner out: they'd need the owner's email too.
 * Nothing here talks to the network, so it can be unit tested.
 */
export const RESET_PATH = "/login/reset";
export const RESET_COOKIE = "caliber_reset";
export const RESET_MINUTES = 60;

const mac = (secret: string, userId: string, exp: number) =>
  createHmac("sha256", secret).update(`password-reset:${userId}:${exp}`).digest("base64url");

/** The cookie's value: who it is for, when it ends, and a signature only the server can make. */
export function makeResetToken(secret: string, userId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + RESET_MINUTES * 60;
  return `${userId}.${exp}.${mac(secret, userId, exp)}`;
}

/** True only for a token made by makeResetToken, for this person, that hasn't ended. */
export function resetTokenValid(secret: string, token: string | null | undefined, userId: string, now = Date.now()): boolean {
  if (!token || !secret || !userId) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [id, expRaw, sig] = parts;
  if (id !== userId || !/^\d{1,12}$/.test(expRaw)) return false;
  const exp = Number(expRaw);
  if (exp * 1000 <= now) return false;
  const want = Buffer.from(mac(secret, id, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Where the emailed link sends people: through /auth/callback, which signs them in, to the reset page. */
export const resetRedirect = (siteUrl: string) => `${siteUrl}/auth/callback?next=${encodeURIComponent(RESET_PATH)}`;
