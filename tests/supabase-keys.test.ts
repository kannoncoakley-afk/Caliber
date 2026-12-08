import { describe, expect, it } from "vitest";
import { serverKeyProblem } from "@/lib/supabase/keys";

// Stand-ins shaped like Supabase's legacy keys (JWTs). Only the middle part is read; nothing is verified here.
const jwt = (claims: object) =>
  ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2lnbmF0dXJl"].join(".");
const URL_ = "https://abcdefgh.supabase.co";
const service = jwt({ iss: "supabase", ref: "abcdefgh", role: "service_role" });

describe("serverKeyProblem", () => {
  it("accepts the right keys", () => {
    expect(serverKeyProblem(service, URL_)).toBeNull();
    expect(serverKeyProblem(` ${service}\n`, URL_)).toBeNull(); // stray space or line break
    expect(serverKeyProblem("sb_secret_abc123", URL_)).toBeNull();
    expect(serverKeyProblem(service, "https://db.example.com")).toBeNull(); // self-hosted: can't compare projects
  });

  it("names a missing key", () => {
    expect(serverKeyProblem(undefined, URL_)).toMatch(/isn't set/);
    expect(serverKeyProblem("   ", URL_)).toMatch(/isn't set/);
  });

  it("catches the public keys pasted in place of the secret one", () => {
    expect(serverKeyProblem(jwt({ ref: "abcdefgh", role: "anon" }), URL_)).toMatch(/anon key/);
    expect(serverKeyProblem("sb_publishable_abc123", URL_)).toMatch(/publishable key/);
  });

  it("catches a key from another Supabase project", () => {
    expect(serverKeyProblem(jwt({ ref: "zzzzzzzz", role: "service_role" }), URL_)).toMatch(/different Supabase project/);
  });

  it("catches the usual pasting mistakes", () => {
    expect(serverKeyProblem(`Bearer ${service}`, URL_)).toMatch(/Bearer/);
    expect(serverKeyProblem(`"${service}"`, URL_)).toMatch(/quotation marks/);
    expect(serverKeyProblem("not-a-key", URL_)).toMatch(/doesn't look like/);
    expect(serverKeyProblem("a.b.c", URL_)).toMatch(/doesn't look like/);
  });

  it("never repeats the key in its message", () => {
    for (const k of [`Bearer ${service}`, `"${service}"`, jwt({ ref: "zzzzzzzz", role: "service_role" }), "not-a-key"]) {
      expect(serverKeyProblem(k, URL_)).not.toContain(k.replace(/^Bearer |"/g, "").slice(0, 12));
    }
  });
});
