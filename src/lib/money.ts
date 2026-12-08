/** Dollar amounts are stored as whole cents. */

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "$1,234.50", or "—" when there is no amount. */
export function formatMoney(cents: number | null | undefined): string {
  return cents == null ? "—" : USD.format(cents / 100);
}

/** Headline amounts: "$912.50", "$2,910", "$41,200", "$412.5K", "$1.25M". Exact figures stay in tables. */
export function formatMoneyShort(cents: number | null | undefined): string {
  if (cents == null) return "—";
  const sign = cents < 0 ? "-" : "";
  const a = Math.abs(cents) / 100;
  if (a < 1000) return sign + USD.format(a);
  if (a < 100_000) return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
  const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  if (a < 999_950) return `${sign}$${trim((a / 1000).toFixed(1))}K`;
  return `${sign}$${trim((a / 1_000_000).toFixed(2))}M`;
}

/**
 * Reads a dollar amount typed by staff ("24.99", "$1,250", " 5 ").
 * Returns cents, null for a blank field, or undefined when it isn't a valid amount.
 */
export function parseCents(input: FormDataEntryValue | null | undefined, max = 100_000_000): number | null | undefined {
  const s = String(input ?? "").replace(/[$,\s]/g, "");
  if (s === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined;
  const cents = Math.round(Number(s) * 100);
  return cents <= max ? cents : undefined;
}
