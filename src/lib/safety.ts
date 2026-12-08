/**
 * Pickup safety: whether the background check lets the store hand over a firearm today.
 * The database enforces the same rule (supabase/migrations/0004), so a mistake in the
 * app cannot release a denied, expired or early delayed transfer.
 *
 * - A denial blocks the transfer.
 * - A NICS check is good for 30 calendar days from the first contact (27 CFR 478.102(c)).
 * - A delayed check waits for a proceed, unless the owner chose to release on the
 *   transfer date NICS gives when no answer has come.
 * - A qualifying state permit (ATF's Permanent Brady list) replaces the check.
 */
import { addDays, formatDay } from "@/lib/dates";
import type { NicsResult } from "@/lib/types";

export const NICS_VALID_DAYS = 30;

export const NICS_LABEL: Record<NicsResult, string> = {
  proceed: "Proceed",
  delayed: "Delayed",
  denied: "Denied",
  permit: "Qualifying permit (no NICS check)",
};

export const NICS_RESULTS = Object.keys(NICS_LABEL) as NicsResult[];

export interface BackgroundCheck {
  nics_result?: NicsResult | null;
  nics_contacted_on?: string | null;
  nics_transfer_date?: string | null;
}

export interface PickupCheck {
  /** The firearm may be handed over today. */
  ok: boolean;
  tone: "ok" | "wait" | "stop";
  message: string;
  /** Last day the check can be used. */
  goodThrough?: string;
}

export function pickupCheck(c: BackgroundCheck, opts: { allowDefaultProceed: boolean; today: string }): PickupCheck {
  const { today } = opts;
  if (!c.nics_result) return { ok: false, tone: "wait", message: "Run the background check and record the result." };
  if (c.nics_result === "denied") {
    return { ok: false, tone: "stop", message: "Denied. Do not transfer. Cancel this transfer and follow your denial procedure." };
  }
  if (c.nics_result === "permit") {
    return { ok: true, tone: "ok", message: "Qualifying permit: no NICS check needed. Make sure the permit is on ATF's Permanent Brady list." };
  }
  if (!c.nics_contacted_on) return { ok: false, tone: "wait", message: "Enter the date you first contacted NICS." };
  if (c.nics_contacted_on > today) return { ok: false, tone: "stop", message: "The check date can't be in the future." };
  const goodThrough = addDays(c.nics_contacted_on, NICS_VALID_DAYS);
  if (today > goodThrough) {
    return { ok: false, tone: "stop", goodThrough,
      message: `This check expired after ${formatDay(goodThrough)} (30 days). Run a new check before the transfer.` };
  }
  if (c.nics_result === "proceed") {
    return { ok: true, tone: "ok", goodThrough, message: `Proceed. Good through ${formatDay(goodThrough)}.` };
  }
  if (!opts.allowDefaultProceed) {
    return { ok: false, tone: "wait", goodThrough,
      message: `Delayed. Your store waits for a proceed. Update the result when NICS answers (good through ${formatDay(goodThrough)}).` };
  }
  if (!c.nics_transfer_date) {
    return { ok: false, tone: "wait", goodThrough, message: "Delayed. Enter the transfer date NICS gave, or wait for a proceed." };
  }
  if (today < c.nics_transfer_date) {
    return { ok: false, tone: "wait", goodThrough,
      message: `Delayed. Earliest release is ${formatDay(c.nics_transfer_date)}, if no denial comes first.` };
  }
  return { ok: true, tone: "ok", goodThrough,
    message: `Delayed, no answer: release allowed from ${formatDay(c.nics_transfer_date)} through ${formatDay(goodThrough)}.` };
}

/** The ID line on the counter checklist, with the federal age and residency rules. */
export function idCheckLabel(type: "handgun" | "long_gun"): string {
  return type === "handgun"
    ? "Photo ID checked: matches the order, buyer is 21 or older and lives in this state"
    : "Photo ID checked: matches the order, buyer is 18 or older";
}
