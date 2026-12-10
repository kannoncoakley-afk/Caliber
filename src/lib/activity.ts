/**
 * Plain-English lines for the activity log (audit_log rows written by database triggers).
 * Lines marked `alert` are shown in red: things an owner should look at.
 */
import { formatMoney } from "@/lib/money";
import { MOVE_REASON_LABEL } from "@/lib/inventory";
import { TICKET_CATEGORY_LABEL, TICKET_STATUS_LABEL } from "@/lib/tickets";
import { NICS_LABEL } from "@/lib/safety";
import { idleLabel } from "@/lib/security";
import { STATUS_LABEL, type AuditRow } from "@/lib/types";

export type ActivityCategory = "transfers" | "tickets" | "inventory" | "book" | "team" | "settings" | "signins";

export const ACTIVITY_FILTERS: Record<ActivityCategory, { label: string; prefixes: string[] }> = {
  transfers: { label: "Transfers", prefixes: ["transfer."] },
  tickets: { label: "Tickets", prefixes: ["ticket."] },
  inventory: { label: "Inventory", prefixes: ["item.", "import."] },
  book: { label: "Bound book", prefixes: ["book.", "import."] },
  team: { label: "Team", prefixes: ["member.", "invite."] },
  settings: { label: "Settings", prefixes: ["store."] },
  signins: { label: "Sign-ins", prefixes: ["auth."] },
};

export interface ActivityLine { text: string; alert: boolean }

const STORE_FIELDS: Record<string, string> = {
  name: "store name", notice_name: "name used in texts", phone: "store phone", ffl_ship_to: "ship-to details",
  timezone: "time zone", transfer_fee_cents: "transfer fee", free_storage_days: "free storage days",
  pickup_hours: "pickup hours", slug: "booking link",
};

const label = (map: Record<string, string>, v: unknown) => (typeof v === "string" ? map[v] ?? v : "");
const text = (v: unknown) => (v == null ? "" : String(v));
const cents = (v: unknown) => (typeof v === "number" ? formatMoney(v) : "none");
const count = (v: unknown, noun: string) => {
  const x = Number(v ?? 0);
  return `${Number.isFinite(x) ? x.toLocaleString("en-US") : "?"} ${noun}${x === 1 ? "" : "s"}`;
};

function storeChanges(changes: Record<string, unknown>): string[] {
  const out: string[] = [];
  const rest: string[] = [];
  for (const [k, v] of Object.entries(changes)) {
    if (k === "require_mfa") out.push(v ? "required two-step sign-in for everyone" : "stopped requiring two-step sign-in");
    else if (k === "idle_timeout_minutes") out.push(`auto sign-out: ${idleLabel(Number(v)).toLowerCase()}`);
    else if (k === "allow_default_proceed") out.push(v ? "delayed checks: release on the NICS transfer date" : "delayed checks: wait for a proceed");
    else if (k === "terms_version") out.push(`accepted Caliber's Terms (${text(v)})`);
    else if (k === "transfer_fee_cents") out.push(`transfer fee: ${cents(v)}`);
    else if (k === "book_enabled") out.push(v ? "made Caliber the store's bound book" : "turned off the bound book (its lines are kept)");
    else if (k === "book_numbered_4473") out.push(v ? "4473s are numbered and filed in order" : "4473s aren't numbered");
    else if (k === "license_number") out.push(`license number: ${text(v) || "none"}`);
    else if (k === "terms_accepted_at" || k === "terms_accepted_by" || k === "book_started_at") continue;
    else rest.push(STORE_FIELDS[k] ?? k.replace(/_/g, " "));
  }
  if (rest.length) out.push(`changed ${rest.join(", ")}`);
  return out;
}

export function describeActivity(row: Pick<AuditRow, "action" | "detail">, transferNumber?: number): ActivityLine {
  const d = (row.detail ?? {}) as Record<string, unknown>;
  const ok = (t: string): ActivityLine => ({ text: t, alert: false });
  const alert = (t: string): ActivityLine => ({ text: t, alert: true });
  const n = d.number ?? transferNumber ?? "?";
  switch (row.action) {
    case "transfer.created":
      return ok(`Booked transfer #${n}`);
    case "transfer.updated": {
      const from = text(d.from), to = text(d.to);
      if (from && to && from !== to) {
        return to === "cancelled" ? ok(`Cancelled transfer #${n}`) : ok(`Transfer #${n}: ${label(STATUS_LABEL, from)} → ${label(STATUS_LABEL, to)}`);
      }
      if (d.notes_changed) return ok(`Transfer #${n}: notes edited`);
      if (d.tracking_changed) return ok(`Transfer #${n}: tracking number changed`);
      if (d.nics_result === "denied") return alert(`Transfer #${n}: background check recorded as Denied`);
      const nics = typeof d.nics_result === "string" ? ` (background check: ${label(NICS_LABEL, d.nics_result)})` : "";
      return ok(`Transfer #${n}: checklist or details updated${nics}`);
    }
    case "ticket.created":
      return ok(`Opened service ticket #${n} (${label(TICKET_CATEGORY_LABEL, d.category)})`);
    case "ticket.updated": {
      const from = text(d.from), to = text(d.to);
      if (from && to && from !== to) return ok(`Service ticket #${n}: ${label(TICKET_STATUS_LABEL, from)} → ${label(TICKET_STATUS_LABEL, to)}`);
      return ok(`Service ticket #${n} updated${typeof d.final_cents === "number" ? ` (final ${cents(d.final_cents)}${d.paid ? ", paid" : ""})` : ""}`);
    }
    case "item.created":
      return ok(`Added ${text(d.name)}${d.serial ? ` (serial ${text(d.serial)})` : ""}, ${text(d.quantity ?? 0)} on hand`);
    case "item.updated": {
      const changes = (d.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const parts = Object.entries(changes).map(([k, c]) =>
        k === "price_cents" ? `price ${cents(c.from)} → ${cents(c.to)}`
        : k === "cost_cents" ? `cost ${cents(c.from)} → ${cents(c.to)}`
        : k === "archived" ? (c.to ? "archived" : "restored")
        : k === "serial" ? `serial ${text(c.from) || "none"} → ${text(c.to) || "none"}`
        : k.replace(/_/g, " "));
      const serialChange = "serial" in changes;
      return { text: `Edited ${text(d.name)}: ${parts.join(", ")}`, alert: serialChange };
    }
    case "item.stock": {
      const delta = Number(d.delta);
      return ok(`${text(d.name)}: ${label(MOVE_REASON_LABEL, d.reason).toLowerCase()} ${delta > 0 ? "+" : ""}${delta}, ${text(d.quantity_after)} on hand`);
    }
    case "item.lost_stolen":
      return alert(`Lost or stolen: ${text(d.name)}${d.serial ? `, serial ${text(d.serial)}` : ""}`);
    case "book.entered":
      return ok(`Bound book line ${n}: received ${text(d.manufacturer)} ${text(d.model)}, serial ${text(d.serial)}, from ${text(d.from)}${d.brought_forward ? " (brought forward from the old book)" : ""}`);
    case "book.disposed": {
      const kind = text(d.kind);
      const what = kind === "sale" ? `sold to ${text(d.to)}` : kind === "licensee" ? `transferred to ${text(d.to)}`
        : kind === "return" ? `returned to ${text(d.to)}` : kind === "lost_stolen" ? "lost or stolen" : `went to ${text(d.to)}`;
      const line = `Bound book line ${n} (${text(d.manufacturer)} ${text(d.model)}, serial ${text(d.serial)}): ${what}`;
      return kind === "lost_stolen" ? alert(line) : ok(line);
    }
    case "book.corrected": {
      const fields = (Array.isArray(d.fields) ? d.fields : []).map(String)
        .filter((f) => f !== "disposed_entered_at" && f !== "disposed_entered_by").map((f) => f.replace(/_/g, " "));
      const line = d.disposition_removed ? `Removed the disposition of bound book line ${n}` : `Corrected bound book line ${n}: ${fields.join(", ")}`;
      return { text: `${line} ("${text(d.reason)}")`, alert: !!d.serial_changed || !!d.disposition_removed };
    }
    case "book.linked": {
      const to = d.to === "ticket" ? "service ticket" : d.to === "item" ? "an inventory item" : "transfer";
      return ok(`Linked bound book line ${text(d.number)} (serial ${text(d.serial)}) to ${to}${d.target_number != null ? ` #${text(d.target_number)}` : ""}`);
    }
    case "import.started": {
      const what = d.kind === "stock" ? "other stock into inventory"
        : `firearms into ${d.to_book && d.to_inventory ? "the bound book and inventory" : d.to_book ? "the bound book" : "inventory"}`;
      return ok(`Started import #${n}: ${what}${d.file ? ` from ${text(d.file)}` : ""} (${count(d.rows, "row")})`);
    }
    case "import.finished": {
      const range = d.first_line != null && d.last_line != null
        ? (d.first_line === d.last_line ? ` (line ${text(d.first_line)})` : ` (lines ${text(d.first_line)} to ${text(d.last_line)})`) : "";
      const parts = [
        Number(d.lines) > 0 ? `${count(d.lines, "bound book line")} written${range}` : "",
        Number(d.items) > 0 ? `${count(d.items, "item")} added to inventory` : "",
        Number(d.skipped) > 0 ? `${text(d.skipped)} left out` : "",
        Number(d.problems) > 0 ? `${text(d.problems)} to fix in the file` : "",
      ].filter(Boolean);
      return ok(`Import #${n} finished: ${parts.length ? parts.join(", ") : "nothing added"}`);
    }
    case "import.undone":
      return alert(`Undid import #${n}: ${count(d.archived, "item")} archived${Number(d.kept) > 0 ? `, ${text(d.kept)} kept (sold or changed since)` : ""}`);
    case "book.downloaded":
      return ok(`Downloaded a copy of the bound book (${text(d.rows)} lines)`);
    case "member.added":
      return ok(`Added ${text(d.email)} as ${text(d.role)}`);
    case "member.role_changed":
      return ok(`Changed ${text(d.email)} from ${text(d.from)} to ${text(d.to)}`);
    case "member.removed":
      return ok(`Removed ${text(d.email)} from the store`);
    case "member.two_step_reset":
      return alert(`Reset two-step sign-in for ${text(d.email)}`);
    case "invite.sent":
      return ok(`Invited ${text(d.email)} as ${text(d.role)}`);
    case "invite.cancelled":
      return ok(`Cancelled the invite for ${text(d.email)}`);
    case "store.updated": {
      const parts = storeChanges((d.changes ?? {}) as Record<string, unknown>);
      const risky = "require_mfa" in ((d.changes ?? {}) as object) && !(d.changes as Record<string, unknown>).require_mfa;
      return { text: parts.length ? `Settings: ${parts.join("; ")}` : "Settings saved", alert: risky };
    }
    case "auth.sign_in":
      return ok(`Signed in${d.device ? ` (${text(d.device)}${d.ip ? `, ${text(d.ip)}` : ""})` : ""}`);
    case "auth.two_step_ok":
      return ok("Entered a two-step code");
    case "auth.two_step_failed":
      return alert("Entered a wrong two-step code");
    case "auth.two_step_added":
      return ok("Turned on two-step sign-in");
    case "auth.two_step_removed":
      return alert("Removed an authenticator from their account");
    case "auth.idle_sign_out":
      return ok("Signed out after no activity");
    default:
      return ok(row.action);
  }
}
