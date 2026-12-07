import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notify", () => ({ deliver: vi.fn() }));
import { ageLabel, needsAttention } from "@/lib/transfers";
import type { Transfer } from "@/lib/types";

const now = Date.parse("2026-12-07T18:00:00Z");
const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
const t = (p: Partial<Transfer>) => ({ status: "expected", booked_at: ago(0), arrived_at: null, ...p }) as Transfer;

describe("age labels", () => {
  it("reads naturally", () => {
    expect(ageLabel(t({ booked_at: ago(0) }), now)).toBe("Booked today");
    expect(ageLabel(t({ booked_at: ago(1) }), now)).toBe("1 day since booked");
    expect(ageLabel(t({ booked_at: ago(3) }), now)).toBe("3 days since booked");
    expect(ageLabel(t({ status: "arrived", arrived_at: ago(0) }), now)).toBe("Arrived today");
    expect(ageLabel(t({ status: "scheduled", arrived_at: ago(1) }), now)).toBe("1 day on shelf");
    expect(ageLabel(t({ status: "done", arrived_at: ago(5) }), now)).toBe("");
  });
  it("flags late shipments and long shelf time", () => {
    expect(needsAttention(t({ booked_at: ago(8) }), now)).toBe(true);
    expect(needsAttention(t({ booked_at: ago(7) }), now)).toBe(false);
    expect(needsAttention(t({ status: "arrived", arrived_at: ago(10) }), now)).toBe(true);
  });
});
