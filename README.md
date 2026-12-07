# Caliber

Transfer desk software for licensed firearms dealers (Stage 1 of the Caliber plan).

Customers book a transfer on the store's page, staff check packages in by scanning
the tracking number, customers get a notice and pick a pickup time, and staff
close the pickup with a counter checklist.

## What's built

| Area | Where |
| --- | --- |
| Customer booking page, one per store | `src/app/s/[slug]` |
| Customer tracking page and pickup times | `src/app/t/[token]` (unguessable link) |
| Dealer dashboard: check-in by scan, filters, search, pickup booking, counter checklist, reminders, cancel | `src/app/dashboard` |
| Store settings: text name, ship-to details, fee, storage days, time zone, pickup hours | `src/app/dashboard/settings` |
| CSV export of all transfers | `src/app/dashboard/export` |
| Staff sign-in and store setup | `src/app/login`, `src/app/setup` |
| Database, per-store security, status rules, audit log | `supabase/migrations/0001_init.sql` |
| Notices by text and email with swappable providers | `src/lib/notify` |

## Rules built into the code

- **Store separation.** Every row belongs to a store; Postgres row-level security
  blocks staff from reading or changing another store's data.
- **Texts never name a firearm.** Carriers filter firearm content. Templates use the
  order number only, and a test fails the build if a firearm word appears. Each store
  sets a "name used in texts" without firearm words.
- **Forward-only statuses.** Expected → arrived → scheduled → done. Closed transfers
  cannot reopen, and pickup requires all three checklist items.
- **No compliance records.** Caliber records only that ID, Form 4473 and the background
  check were confirmed. The 4473 and NICS result stay in the store's compliance system.
- **Nothing is deleted.** Transfers are cancelled, never deleted; every change is in the audit log.

## Run it

1. Create a project at supabase.com (free tier is fine).
2. In the Supabase SQL editor, run `supabase/migrations/0001_init.sql`.
3. In Supabase, turn on multi-factor authentication and email confirmation under Authentication.
4. Copy `.env.example` to `.env.local` and fill in the Supabase URL and keys.
5. `npm install`, then `npm run dev`, and open http://localhost:3000.
6. Create an account, set up a store, then open `/s/<your-link>` to book a test transfer.

Notices print to the terminal until you set `NOTIFY_SMS_PROVIDER` and `NOTIFY_EMAIL_PROVIDER`.

## Tests

- `npm test`: notice wording, pickup time math, phone numbers, CSV export.
- `npm run test:db`: starts a throwaway local Postgres, applies the migration, and checks
  store separation, numbering, status rules, the checklist rule, the audit log and
  that staff cannot delete transfers. Needs Postgres installed locally.
- `npm run typecheck` and `npm run build`.

## Deploy

Push to GitHub, import the repository in Vercel, add the same environment variables,
and set `NEXT_PUBLIC_SITE_URL` to your domain.

## Before the first real store

- [ ] Choose a texting provider that accepts firearm-business account notices, and point `SMS_WEBHOOK_URL` at it (or write an adapter in `src/lib/notify`).
- [ ] Confirm in writing that your billing processor accepts FFL customers.
- [ ] Terms of Service and Privacy Policy reviewed by a lawyer.
- [ ] Supabase: MFA on, point-in-time backups on, separate projects for testing and production.
- [ ] Add rate limiting to the public booking form (Vercel firewall or a small limiter).
- [ ] Add error monitoring (Sentry) and an uptime check.

## Next up (Stage 1 polish)

Staff invites by email, online fee payment, customer notice history on each transfer,
walk-in transfers created by staff, and session refresh middleware.
