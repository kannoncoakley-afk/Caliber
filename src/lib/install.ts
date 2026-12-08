/**
 * Which way to offer installing Caliber as an app, worked out from what the browser reports.
 * Kept free of browser objects so it can be tested without a browser.
 *
 * - "prompt": the browser has its own install dialog ready (Chrome, Edge, Samsung Internet).
 * - "ios": iPhone and iPad have no dialog: Share, then Add to Home Screen.
 * - "mac": Safari 17 and later on a Mac: File, then Add to Dock.
 * Other browsers (Firefox, Chrome before its dialog is ready) get no offer.
 */
export type InstallOffer = "prompt" | "ios" | "mac";

/** How long "Not now" hides the offer in that browser. */
export const INSTALL_SNOOZE_DAYS = 30;

export type BrowserFacts = {
  userAgent: string;
  /** navigator.maxTouchPoints. An iPad asks for desktop sites and says it is a Mac, but has touch. */
  maxTouchPoints: number;
  /** Already running as an installed app. */
  standalone: boolean;
  /** The browser's install dialog is ready (it fired beforeinstallprompt). */
  canPrompt: boolean;
  /** When "Not now" was last chosen, in milliseconds since 1970, or null. */
  snoozedAt: number | null;
  now: number;
};

export function isIos(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

/** Safari 17 or later on a Mac. Chrome, Edge, Firefox and Opera on a Mac name themselves in the user agent. */
export function isMacSafariWithDock(ua: string, maxTouchPoints: number): boolean {
  if (!/Macintosh/.test(ua) || !/Safari\//.test(ua) || maxTouchPoints > 1) return false;
  if (/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|OPR|Opera/.test(ua)) return false;
  return Number(ua.match(/Version\/(\d+)/)?.[1] ?? 0) >= 17;
}

export function installOffer(f: BrowserFacts): InstallOffer | null {
  if (f.standalone) return null;
  if (f.snoozedAt !== null && f.now - f.snoozedAt < INSTALL_SNOOZE_DAYS * 86_400_000) return null;
  if (f.canPrompt) return "prompt";
  if (isIos(f.userAgent, f.maxTouchPoints)) return "ios";
  if (isMacSafariWithDock(f.userAgent, f.maxTouchPoints)) return "mac";
  return null;
}

/** What to call this device in the offer. */
export function deviceName(ua: string, maxTouchPoints: number): "computer" | "phone" | "tablet" | "iPhone" | "iPad" {
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "phone" : "tablet";
  return "computer";
}
