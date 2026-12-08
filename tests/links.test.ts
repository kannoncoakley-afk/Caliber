import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { env } from "@/lib/env";
import { bookingLink, inviteLink } from "@/lib/links";
import { emailIsConnected } from "@/lib/notify";

const NAMES = ["NEXT_PUBLIC_SITE_URL", "VERCEL_PROJECT_PRODUCTION_URL", "NOTIFY_EMAIL_PROVIDER"] as const;
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
function setEnv(values: Partial<Record<(typeof NAMES)[number], string>>) {
  for (const n of NAMES) {
    if (values[n] === undefined) delete process.env[n];
    else process.env[n] = values[n];
  }
}
afterEach(() => setEnv(saved as Record<string, string>));

describe("site address in links", () => {
  it("uses NEXT_PUBLIC_SITE_URL when it is set", () => {
    setEnv({ NEXT_PUBLIC_SITE_URL: " https://app.example.com/ ", VERCEL_PROJECT_PRODUCTION_URL: "caliber-x.vercel.app" });
    expect(env.siteUrl()).toBe("https://app.example.com");
  });

  it("falls back to Vercel's production address, never a test address", () => {
    setEnv({ VERCEL_PROJECT_PRODUCTION_URL: "caliber-x.vercel.app" });
    expect(env.siteUrl()).toBe("https://caliber-x.vercel.app");
  });

  it("uses this computer only when running locally", () => {
    setEnv({});
    expect(env.siteUrl()).toBe("http://localhost:3000");
  });

  it("builds the booking and invite links from it", () => {
    setEnv({ VERCEL_PROJECT_PRODUCTION_URL: "caliber-x.vercel.app" });
    expect(bookingLink({ slug: "demo-firearms" })).toBe("https://caliber-x.vercel.app/s/demo-firearms");
    expect(bookingLink({ slug: "a b/c" })).toBe("https://caliber-x.vercel.app/s/a%20b%2Fc");
    expect(inviteLink("abc123")).toBe("https://caliber-x.vercel.app/invite/abc123");
  });
});

describe("emailIsConnected", () => {
  it("is false until an email service is set up", () => {
    setEnv({});
    expect(emailIsConnected()).toBe(false);
    setEnv({ NOTIFY_EMAIL_PROVIDER: "console" });
    expect(emailIsConnected()).toBe(false);
    setEnv({ NOTIFY_EMAIL_PROVIDER: "postmark" });
    expect(emailIsConnected()).toBe(true);
  });
});
