import { DbUpdateNotice } from "@/components/DbUpdateNotice";

/** Shown on pages that need database update 0004 until it has been run in Supabase. */
export function Update4Notice({ what }: { what: string }) {
  return <DbUpdateNotice what={what} update="0004" file="0004_security_inventory_tickets.sql" />;
}
