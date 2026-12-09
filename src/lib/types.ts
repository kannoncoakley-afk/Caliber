export type TransferStatus = "expected" | "arrived" | "scheduled" | "done" | "cancelled";
export type Role = "owner" | "manager" | "clerk";
export type NicsResult = "proceed" | "delayed" | "denied" | "permit";

export interface Store {
  id: string;
  slug: string;
  name: string;
  notice_name: string;
  phone: string | null;
  ffl_ship_to: string;
  timezone: string;
  transfer_fee_cents: number;
  free_storage_days: number;
  pickup_hours: Record<string, string[]>;
  terms_version: string | null;
  terms_accepted_at: string | null;
  terms_accepted_by: string | null;
  // Added by database update 0004; missing until it runs (see hasUpdate4).
  require_mfa?: boolean;
  idle_timeout_minutes?: number;
  allow_default_proceed?: boolean;
  // Added by database update 0005; missing until it runs (see hasUpdate5).
  /** A demo store: sample data, never sends texts or emails. Set when the store is made. */
  is_demo?: boolean;
}

/** Database update 0004 has run: two-step rules, inventory, tickets, pickup safety. */
export const hasUpdate4 = (s: Pick<Store, "require_mfa">) => typeof s.require_mfa === "boolean";

/** Database update 0005 has run: demo stores. */
export const hasUpdate5 = (s: Pick<Store, "is_demo">) => typeof s.is_demo === "boolean";

export interface Checklist {
  id_checked: boolean;
  form_4473_done: boolean;
  background_proceed: boolean;
}

export interface Transfer {
  id: string;
  store_id: string;
  number: number;
  public_token: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  firearm_type: "handgun" | "long_gun";
  item_description: string;
  source: string | null;
  tracking: string | null;
  status: TransferStatus;
  pickup_at: string | null;
  booked_at: string;
  arrived_at: string | null;
  completed_at: string | null;
  fee_cents: number;
  fee_paid: boolean;
  checklist: Checklist;
  notes: string | null;
  sms_consent: boolean;
  sms_consent_at: string | null;
  sms_consent_source: "booking_page" | "tracking_page" | "staff" | "legacy_notice" | null;
  sms_consent_text: string | null;
  sms_opted_out_at: string | null;
  // Pickup safety (update 0004). Dates are YYYY-MM-DD.
  nics_result?: NicsResult | null;
  nics_contacted_on?: string | null;
  nics_transfer_date?: string | null;
}

export const STATUS_LABEL: Record<TransferStatus, string> = {
  expected: "Waiting on shipment",
  arrived: "On the shelf",
  scheduled: "Pickup booked",
  done: "Picked up",
  cancelled: "Cancelled",
};

// Work tickets: repairs, gunsmithing, cleaning, installs ----------------------

export type TicketStatus = "open" | "in_progress" | "waiting_parts" | "ready" | "picked_up" | "cancelled";
export type TicketCategory = "repair" | "gunsmithing" | "cleaning" | "install" | "custom" | "other";

export interface WorkTicket {
  id: string;
  store_id: string;
  number: number;
  public_token: string;
  status: TicketStatus;
  category: TicketCategory;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  item_description: string;
  serial: string | null;
  is_firearm: boolean;
  work_requested: string;
  work_done: string | null;
  assigned_to: string | null;
  promised_on: string | null;
  estimate_cents: number | null;
  final_cents: number | null;
  paid: boolean;
  logged_in_book: boolean;
  returned_to_owner_checked: boolean;
  received_at: string;
  ready_at: string | null;
  closed_at: string | null;
  updated_at: string;
  sms_consent: boolean;
  sms_consent_at: string | null;
  sms_consent_source: "booking_page" | "tracking_page" | "staff" | "legacy_notice" | null;
  sms_consent_text: string | null;
  sms_opted_out_at: string | null;
}

export interface TicketEvent {
  id: number;
  ticket_id: string;
  kind: "created" | "status" | "assigned" | "note" | "part";
  body: string | null;
  actor: string | null;
  at: string;
}

// Inventory -------------------------------------------------------------------

export type ItemKind = "firearm" | "ammunition" | "optic" | "part" | "accessory" | "apparel" | "other";
export type MoveReason =
  | "opening" | "received" | "returned" | "sold" | "used_in_repair" | "damaged"
  | "lost_stolen" | "transferred_out" | "count" | "other";

export interface InventoryItem {
  id: string;
  store_id: string;
  kind: ItemKind;
  name: string;
  brand: string | null;
  model: string | null;
  sku: string | null;
  upc: string | null;
  caliber: string | null;
  serial: string | null;
  condition: "new" | "used";
  location: string | null;
  cost_cents: number | null;
  price_cents: number | null;
  quantity: number;
  reorder_point: number | null;
  received_on: string;
  archived: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryMove {
  id: number;
  store_id: string;
  item_id: string;
  delta: number;
  reason: MoveReason;
  note: string | null;
  ticket_id: string | null;
  unit_cost_cents: number | null;
  quantity_after: number | null;
  actor: string | null;
  at: string;
}

export interface AuditRow {
  id: number;
  transfer_id: string | null;
  actor: string | null;
  action: string;
  detail: Record<string, unknown>;
  at: string;
}
