/**
 * Plain words for the errors Supabase sign-in emails and password changes can return.
 * Codes from Supabase's auth error list. Nothing here talks to the network, so it can be
 * unit tested.
 */
export type AuthProblem = { code?: string; status?: number; message?: string };

export const EMAIL_LIMIT = "Caliber has sent too many emails in the last hour. Wait a few minutes, then try again.";
export const EMAIL_FAILED = "Caliber couldn't send the email just now. Try again in a few minutes. If it keeps happening, contact Caliber support.";

const tooMany = (e: AuthProblem) =>
  e.code === "over_email_send_rate_limit" || e.code === "over_request_rate_limit" || e.status === 429;

/**
 * True when the email itself couldn't go out. Without a custom email server, Supabase only
 * emails the project's own team (email_address_not_authorized); a broken one fails with
 * "Error sending ... email".
 */
export const emailNotSent = (e: AuthProblem) =>
  e.code === "email_address_not_authorized" || /error sending .*email/i.test(e.message ?? "");

/** For "Create account". */
export function signUpMessage(e: AuthProblem): string {
  if (tooMany(e)) return EMAIL_LIMIT;
  if (emailNotSent(e)) return EMAIL_FAILED;
  if (e.code === "weak_password") return "Choose a stronger password: at least 12 characters, and not one you use anywhere else.";
  if (e.code === "user_already_exists" || e.code === "email_exists") return "An account already uses that email. Sign in, or use Forgot your password.";
  if (e.code === "email_address_invalid" || e.code === "validation_failed") return "Check the email address, then try again.";
  if (e.code === "signup_disabled" || e.code === "email_provider_disabled") return "New accounts can't be made right now. Contact Caliber support.";
  return `Couldn't create the account: ${e.message || "unknown problem"}`;
}

/** For "Email me a reset link". Never says whether an account uses the address. */
export function resetEmailMessage(e: AuthProblem): string {
  return tooMany(e) ? EMAIL_LIMIT : EMAIL_FAILED;
}

/** For saving the new password. */
export function newPasswordMessage(e: AuthProblem): string {
  if (e.code === "same_password") return "That's already your password. Choose a different one, or go back and sign in with it.";
  if (e.code === "weak_password") return "Choose a stronger password: longer, and not one you use anywhere else.";
  if (e.code === "insufficient_aal") return "Enter the 6-digit code from your authenticator app, then save again.";
  if (e.code === "reauthentication_needed") return "For safety, ask for a new reset link, then choose the password within a few minutes.";
  if (tooMany(e)) return "Too many tries. Wait a few minutes, then try again.";
  return "Caliber couldn't save the new password just now. Try again in a moment.";
}
