import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IDLE_CHOICES, describeDevice, idleLabel, jwtClaims, qrDataUrl, sessionAal, totpCode } from "@/lib/security";
import { contentSecurityPolicy } from "../next.config";

const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

describe("session level", () => {
  it("reads aal2 from the access token", () => {
    expect(sessionAal(token({ aal: "aal2", sub: "u" }))).toBe("aal2");
    expect(sessionAal(token({ aal: "aal1" }))).toBe("aal1");
  });
  it("treats missing or broken tokens as aal1", () => {
    expect(sessionAal(null)).toBe("aal1");
    expect(sessionAal("nonsense")).toBe("aal1");
    expect(jwtClaims("a.!!!.c")).toEqual({});
  });
});

describe("devices", () => {
  it("names common browsers and systems", () => {
    expect(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome on Windows");
    expect(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge on Windows");
    expect(describeDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe("Firefox on Mac");
    expect(describeDevice(null)).toBe("Unknown device");
  });
});

describe("two-step codes", () => {
  it("accepts six digits with spaces or dashes", () => {
    expect(totpCode("123 456")).toBe("123456");
    expect(totpCode("123-456")).toBe("123456");
    expect(totpCode("12345")).toBeNull();
    expect(totpCode("abcdef")).toBeNull();
    expect(totpCode(null)).toBeNull();
  });
  it("turns the QR code into an image address the page can show", () => {
    expect(qrDataUrl("<svg/>")).toBe("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
    expect(qrDataUrl("data:image/svg+xml;utf-8,<svg/>")).toBe(qrDataUrl("<svg/>"));
  });
});

describe("auto sign-out", () => {
  it("offers the same choices the database accepts", () => {
    const sql = readFileSync("supabase/migrations/0004_security_inventory_tickets.sql", "utf8");
    expect(sql).toContain(`not in (${IDLE_CHOICES.join(", ")})`);
  });
  it("labels the choices", () => {
    expect(idleLabel(0)).toBe("Off");
    expect(idleLabel(15)).toBe("15 minutes");
    expect(idleLabel(60)).toBe("1 hour");
    expect(idleLabel(240)).toBe("4 hours");
  });
});

describe("content security policy", () => {
  it("blocks framing, plugins and outside form posts", () => {
    expect(contentSecurityPolicy).toContain("frame-ancestors 'none'");
    expect(contentSecurityPolicy).toContain("object-src 'none'");
    expect(contentSecurityPolicy).toContain("form-action 'self'");
    expect(contentSecurityPolicy).toContain("base-uri 'self'");
  });
});
