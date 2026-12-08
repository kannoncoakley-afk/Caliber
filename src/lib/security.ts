/**
 * Small security helpers shared by sign-in, the security page and the activity log.
 * Nothing here talks to the network, so it can be unit tested.
 */

/** The claims inside a Supabase access token. Reading only: getUser() already checked the token. */
export function jwtClaims(token: string | null | undefined): Record<string, unknown> {
  const part = token?.split(".")[1];
  if (!part) return {};
  try {
    const v: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** "aal2" once the person entered an authenticator code this session. */
export function sessionAal(token: string | null | undefined): "aal1" | "aal2" {
  return jwtClaims(token).aal === "aal2" ? "aal2" : "aal1";
}

/** "Chrome on Windows", "Safari on iPhone". Kept short for the activity log. */
export function describeDevice(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\/|FxiOS\//.test(ua) ? "Firefox"
    : /Chrome\/|CriOS\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "Browser";
  const os = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows"
    : /CrOS/.test(ua) ? "Chromebook"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Linux/.test(ua) ? "Linux"
    : "unknown system";
  return `${browser} on ${os}`;
}

/** The 6-digit code from an authenticator app, with spaces or dashes removed; null if it isn't one. */
export function totpCode(input: FormDataEntryValue | null | undefined): string | null {
  const s = String(input ?? "").replace(/[\s-]/g, "");
  return /^\d{6}$/.test(s) ? s : null;
}

/** Supabase returns the enrollment QR code as SVG, sometimes already as a data URL. */
export function qrDataUrl(qr: string): string {
  const svg = qr.replace(/^data:image\/svg\+xml;(utf-8|charset=utf-8),/, "");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Auto sign-out choices, in minutes (0 = off). The database accepts exactly these. */
export const IDLE_CHOICES = [0, 5, 10, 15, 30, 60, 120, 240] as const;

export function idleLabel(minutes: number): string {
  if (!minutes) return "Off";
  return minutes < 60 ? `${minutes} minutes` : minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

/** Cookie the browser updates while staff are active, for auto sign-out. */
export const ACTIVE_COOKIE = "caliber_active";
