export type TransferStatus = "expected" | "arrived" | "scheduled" | "done" | "cancelled";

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
}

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
}

export const STATUS_LABEL: Record<TransferStatus, string> = {
  expected: "Waiting on shipment",
  arrived: "On the shelf",
  scheduled: "Pickup booked",
  done: "Picked up",
  cancelled: "Cancelled",
};
