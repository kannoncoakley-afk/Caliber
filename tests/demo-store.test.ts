import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notify", () => ({ deliver: vi.fn() }));
import type { SupabaseClient } from "@supabase/supabase-js";
import { fillDemoStore } from "@/lib/demo-store";
import { BLOCKED_WORDS } from "@/lib/notify/templates";
import type { Store } from "@/lib/types";

const OWNER = "11111111-1111-4111-8111-111111111111";
const STORE: Store = {
  id: "22222222-2222-4222-8222-222222222222", slug: "demo-0a1b2c3d4e", name: "Demo Store", notice_name: "Demo Store",
  phone: "+15155550100", ffl_ship_to: "Demo Store\n100 Sample Street", timezone: "America/Chicago",
  transfer_fee_cents: 3500, free_storage_days: 14,
  pickup_hours: { mon: ["11:00", "16:30"], tue: ["11:00", "16:30"], wed: ["11:00", "16:30"], thu: ["11:00", "16:30"], fri: ["11:00", "16:30"], sat: ["10:00"] },
  terms_version: "2026-12-01", terms_accepted_at: null, terms_accepted_by: null,
  require_mfa: false, idle_timeout_minutes: 0, allow_default_proceed: false, is_demo: true,
  book_enabled: true, book_started_at: "2026-08-11T15:00:00Z", book_numbered_4473: false, license_number: null,
};

type Row = Record<string, unknown>;

/**
 * Stands in for Supabase: keeps what each insert saves and gives rows an id, a number and a
 * public link token the way the database does. `fail` makes one table's insert fail.
 */
function fakeDb(fail?: string) {
  const saved: Record<string, Row[]> = {};
  const calls: { fn: string; args: Row }[] = [];
  let next = 0;
  const db = {
    rpc(fn: string, args: Row) {
      calls.push({ fn, args });
      return Promise.resolve({ data: null, error: fn === fail ? { message: "only an owner or manager can correct the bound book" } : null });
    },
    from(table: string) {
      return {
        insert(rows: Row[]) {
          const error = table === fail ? { message: "permission denied" } : null;
          const out = error ? null : rows.map((r, i) => ({
            ...r, id: `${table}-${++next}`, number: 1001 + i, public_token: next.toString(16).padStart(32, "0"),
          }));
          if (out) saved[table] = [...(saved[table] ?? []), ...out];
          const done = Promise.resolve({ data: null, error });
          return Object.assign(done, { select: () => Promise.resolve({ data: out, error }) });
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, saved, calls };
}

describe("filling a demo store", () => {
  it("saves orders, tickets, messages, notes, stock and its history, all in the demo store", async () => {
    const { db, saved } = fakeDb();
    expect(await fillDemoStore(db, STORE, OWNER)).toBeNull();
    expect(saved.transfers.length).toBeGreaterThan(30);
    expect(saved.work_tickets.length).toBeGreaterThan(8);
    expect(saved.inventory_items.length).toBeGreaterThan(20);
    for (const rows of Object.values(saved)) for (const r of rows) expect(r.store_id).toBe(STORE.id);

    // Every message belongs to exactly one saved order or ticket, links to its page, and
    // says nothing a phone carrier would filter.
    const transfers = new Map(saved.transfers.map((t) => [t.id, t]));
    const tickets = new Map(saved.work_tickets.map((t) => [t.id, t]));
    const blocked = new RegExp(`\\b(${BLOCKED_WORDS.join("|")})s?\\b`, "i");
    expect(saved.notices.length).toBeGreaterThan(100);
    for (const n of saved.notices) {
      expect(Boolean(n.transfer_id) !== Boolean(n.ticket_id)).toBe(true);
      const owner = n.transfer_id ? transfers.get(n.transfer_id as string) : tickets.get(n.ticket_id as string);
      expect(owner).toBeDefined();
      expect(n.status).toBe("sent");
      expect(n.body).toContain(STORE.notice_name);
      expect(n.body).toContain(`#${owner!.number}`);
      if (n.template !== "completed") expect(n.body).toContain(`/${n.transfer_id ? "t" : "w"}/${owner!.public_token}`);
      expect(n.body).not.toMatch(/undefined|null|NaN/);
      expect(n.body).not.toMatch(blocked);
      expect(Date.parse(n.sent_at as string)).toBeLessThanOrEqual(Date.now());
    }

    for (const e of saved.ticket_events) {
      expect(tickets.has(e.ticket_id as string)).toBe(true);
      expect(e).toMatchObject({ kind: "note", actor: OWNER });
    }

    // Stock changes go in date order with a real item, so stock never dips below zero on the way.
    const items = new Set(saved.inventory_items.map((i) => i.id));
    const at = saved.inventory_moves.map((m) => m.at as string);
    expect(at).toEqual([...at].sort());
    for (const m of saved.inventory_moves) expect(items.has(m.item_id as string)).toBe(true);
  });

  it("writes the sample bound book, tied to the saved orders, tickets and stock, and corrects one line", async () => {
    const { db, saved, calls } = fakeDb();
    expect(await fillDemoStore(db, STORE, OWNER)).toBeNull();
    const lines = saved.book_entries;
    expect(lines.length).toBeGreaterThan(40);
    const ids = (table: string) => new Set(saved[table].map((r) => r.id));
    const [transfers, tickets, items] = [ids("transfers"), ids("work_tickets"), ids("inventory_items")];
    for (const l of lines) {
      expect(l.store_id).toBe(STORE.id);
      expect([l.transfer_id, l.ticket_id, l.item_id].filter(Boolean)).toHaveLength(1);
      if (l.transfer_id) expect(transfers.has(l.transfer_id)).toBe(true);
      if (l.item_id) expect(items.has(l.item_id)).toBe(true);
      if (l.ticket_id) {
        expect(tickets.has(l.ticket_id)).toBe(true);
        const ticket = saved.work_tickets.find((k) => k.id === l.ticket_id)!;
        expect(l.note).toBe(`Service ticket #${ticket.number}`);
        expect(l.serial).toBe(ticket.serial);
      }
      // The database stamps who wrote each line; the plan's own keys stay out.
      for (const k of ["entered_by", "transfer", "ticket", "item"]) expect(l).not.toHaveProperty(k);
    }
    expect(calls).toHaveLength(1);
    const [fix] = calls;
    expect(fix.fn).toBe("book_correct");
    const misread = lines.find((l) => l.id === fix.args.p_entry)!;
    expect(misread).toBeDefined();
    expect((fix.args.p_changes as { serial: string }).serial).not.toBe(misread.serial);
    expect(String(fix.args.p_reason).length).toBeGreaterThan(10);
  });

  it("leaves the book out when the database is older or the book is off", async () => {
    for (const store of [{ ...STORE, book_enabled: false }, { ...STORE, book_enabled: undefined }]) {
      const { db, saved, calls } = fakeDb();
      expect(await fillDemoStore(db, store, OWNER)).toBeNull();
      expect(saved.inventory_moves.length).toBeGreaterThan(0);
      expect(saved.book_entries).toBeUndefined();
      expect(calls).toEqual([]);
    }
  });

  it("refuses to fill a real store", async () => {
    const { db, saved } = fakeDb();
    expect(await fillDemoStore(db, { ...STORE, is_demo: false }, OWNER)).toMatch(/only goes in a demo store/);
    expect(await fillDemoStore(db, { ...STORE, is_demo: undefined }, OWNER)).toMatch(/only goes in a demo store/);
    expect(saved).toEqual({});
  });

  it("says which part failed and stops there", async () => {
    const { db, saved } = fakeDb("work_tickets");
    expect(await fillDemoStore(db, STORE, OWNER)).toBe("Couldn't add the sample service tickets: permission denied");
    expect(saved.notices).toBeUndefined();
    expect(saved.inventory_items).toBeUndefined();
    expect(await fillDemoStore(fakeDb("inventory_moves").db, STORE, OWNER)).toBe("Couldn't add the sample stock history: permission denied");
    expect(await fillDemoStore(fakeDb("book_entries").db, STORE, OWNER)).toBe("Couldn't add the sample bound book: permission denied");
    expect(await fillDemoStore(fakeDb("book_correct").db, STORE, OWNER))
      .toBe("Couldn't add the sample bound book correction: only an owner or manager can correct the bound book");
  });
});
