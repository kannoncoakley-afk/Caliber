import { describe, expect, it } from "vitest";
import { RESET_MINUTES, RESET_PATH, makeResetToken, resetRedirect, resetTokenValid } from "@/lib/reset";
import {
  EMAIL_FAILED, EMAIL_LIMIT, emailNotSent, newPasswordMessage, resetEmailMessage, signUpMessage,
} from "@/lib/auth-messages";

const SECRET = "server-secret";
const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const NOW = Date.UTC(2026, 11, 13, 18, 0, 0);

describe("password reset cookie", () => {
  it("works for the person it was made for, until it ends", () => {
    const t = makeResetToken(SECRET, ME, NOW);
    expect(resetTokenValid(SECRET, t, ME, NOW)).toBe(true);
    expect(resetTokenValid(SECRET, t, ME, NOW + (RESET_MINUTES * 60 - 1) * 1000)).toBe(true);
    expect(resetTokenValid(SECRET, t, ME, NOW + RESET_MINUTES * 60 * 1000)).toBe(false);
  });

  it("doesn't work for anyone else, or with another server's secret", () => {
    const t = makeResetToken(SECRET, ME, NOW);
    expect(resetTokenValid(SECRET, t, OTHER, NOW)).toBe(false);
    expect(resetTokenValid("another-secret", t, ME, NOW)).toBe(false);
  });

  it("can't be made or stretched by hand", () => {
    const t = makeResetToken(SECRET, ME, NOW);
    const [id, exp, sig] = t.split(".");
    // Someone at the browser copies the token onto another person, or pushes the end time out.
    expect(resetTokenValid(SECRET, `${OTHER}.${exp}.${sig}`, OTHER, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, `${id}.${Number(exp) + 86400}.${sig}`, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, `${id}.${exp}.${sig}x`, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, `${id}.${exp}`, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, `${t}.extra`, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, `${id}.soon.${sig}`, ME, NOW)).toBe(false);
  });

  it("refuses missing pieces", () => {
    const t = makeResetToken(SECRET, ME, NOW);
    expect(resetTokenValid(SECRET, undefined, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, "", ME, NOW)).toBe(false);
    expect(resetTokenValid("", t, ME, NOW)).toBe(false);
    expect(resetTokenValid(SECRET, t, "", NOW)).toBe(false);
  });

  it("sends the emailed link through the sign-in callback to the reset page", () => {
    expect(RESET_PATH).toBe("/login/reset");
    expect(resetRedirect("https://caliber.example")).toBe("https://caliber.example/auth/callback?next=%2Flogin%2Freset");
  });
});

describe("sign-up and email messages", () => {
  it("explains an email that couldn't go out without blaming the person", () => {
    const notTeam = { code: "email_address_not_authorized", status: 400, message: "Email address not authorized" };
    const smtp = { code: "unexpected_failure", status: 500, message: "Error sending confirmation email" };
    expect(emailNotSent(notTeam)).toBe(true);
    expect(emailNotSent(smtp)).toBe(true);
    expect(emailNotSent({ message: "Error sending recovery email" })).toBe(true);
    expect(emailNotSent({ code: "weak_password" })).toBe(false);
    expect(signUpMessage(notTeam)).toBe(EMAIL_FAILED);
    expect(signUpMessage(smtp)).toBe(EMAIL_FAILED);
  });

  it("says to wait when too many emails went out", () => {
    expect(signUpMessage({ code: "over_email_send_rate_limit", message: "email rate limit exceeded" })).toBe(EMAIL_LIMIT);
    expect(signUpMessage({ status: 429, message: "Too many requests" })).toBe(EMAIL_LIMIT);
    expect(resetEmailMessage({ code: "over_email_send_rate_limit" })).toBe(EMAIL_LIMIT);
  });

  it("points people with an account to sign in", () => {
    expect(signUpMessage({ code: "user_already_exists", message: "User already registered" })).toMatch(/Sign in, or use Forgot your password/);
    expect(signUpMessage({ code: "email_exists" })).toMatch(/already uses that email/);
  });

  it("covers weak passwords, bad addresses and closed sign-up", () => {
    expect(signUpMessage({ code: "weak_password" })).toMatch(/stronger password/);
    expect(signUpMessage({ code: "email_address_invalid" })).toMatch(/Check the email address/);
    expect(signUpMessage({ code: "signup_disabled" })).toMatch(/can't be made right now/);
    expect(signUpMessage({ message: "Something new" })).toBe("Couldn't create the account: Something new");
    expect(signUpMessage({})).toBe("Couldn't create the account: unknown problem");
  });

  it("never says whether an account exists when a reset email fails", () => {
    expect(resetEmailMessage({ code: "email_address_not_authorized" })).toBe(EMAIL_FAILED);
    expect(resetEmailMessage({ code: "user_not_found" })).toBe(EMAIL_FAILED);
    expect(resetEmailMessage({})).toBe(EMAIL_FAILED);
  });

  it("explains why a new password wasn't saved", () => {
    expect(newPasswordMessage({ code: "same_password" })).toMatch(/already your password/);
    expect(newPasswordMessage({ code: "weak_password" })).toMatch(/stronger password/);
    expect(newPasswordMessage({ code: "insufficient_aal" })).toMatch(/6-digit code/);
    expect(newPasswordMessage({ code: "reauthentication_needed" })).toMatch(/new reset link/);
    expect(newPasswordMessage({ status: 429 })).toMatch(/Too many tries/);
    expect(newPasswordMessage({ message: "boom" })).toMatch(/couldn't save the new password/);
  });
});
