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
| Walk-in transfers entered by staff | `src/app/dashboard/new` |
| Team: invite staff by email, roles, remove people | `src/app/dashboard/team`, `src/app/invite/[token]` |
| Notes and message history on each order | `src/app/dashboard` |
| Spam limits on the public booking and pickup forms | `src/lib/ratelimit.ts` |
| Staff sign-in and store setup | `src/app/login`, `src/app/setup` |
| Database, per-store security, status rules, audit log | `supabase/migrations/0001_init.sql` |
| Notices by text and email with swappable providers | `src/lib/notify` |
| Text opt-in: booking page box, staff-recorded consent, customer on/off from the order page | `src/lib/consent.ts`, `supabase/migrations/0003_consent_terms.sql` |
| Terms acceptance at store setup and from the desk; Terms, Privacy and Texting pages | `src/lib/legal.ts`, `src/app/terms`, `src/app/privacy`, `src/app/texting` |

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
- **Texts only with consent.** A customer is texted only after opting in (the box on the
  booking page, the order page, or staff recording that they agreed). The exact words they
  agreed to, when and where are saved with the order, and opting out stops texts at once.
  Carriers check this wording: change it only in `src/lib/consent.ts`.
- **Terms on record.** Each store keeps the Terms version its owner accepted, when, and by whom.
  Bump `TERMS_VERSION` in `src/lib/legal.ts` when the Terms change; owners then accept again from the desk.

## Run it

1. Create a project at supabase.com (free tier is fine).
2. In the Supabase SQL editor, run each file in `supabase/migrations/` in number order (0001, then 0002, …). Run each one once.
3. In Supabase, turn on multi-factor authentication and email confirmation under Authentication.
4. Copy `.env.example` to `.env.local` and fill in the Supabase URL and keys.
5. `npm install`, then `npm run dev`, and open http://localhost:3000.
6. Create an account, set up a store, then open `/s/<your-link>` to book a test transfer.

Notices print to the terminal until you set `NOTIFY_SMS_PROVIDER` and `NOTIFY_EMAIL_PROVIDER`.

The Terms, Privacy and Texting pages show "Caliber" and send questions to the store until
you set `LEGAL_NAME` (the LLC's exact name) and `CONTACT_EMAIL` (a public business address)
in Vercel. Redeploy after setting them. The pages are drafts until your lawyer reviews them.

## Tests

- `npm test`: notice wording, text consent rules, pickup time math, phone numbers, CSV export.
- `npm run test:db`: starts a throwaway local Postgres, applies every migration, and checks
  store separation, numbering, status rules, the checklist rule, the audit log, that staff
  cannot delete transfers, invites and roles, the last-owner rule, rate limits, text consent
  records and Terms acceptance.
  Needs Postgres installed locally.
- `npm run typecheck` and `npm run build`.

## Deploy

Push to GitHub, import the repository in Vercel, add the same environment variables,
and set `NEXT_PUBLIC_SITE_URL` to your domain.

## Brand

Logo files live in `public/brand/` (served at `/brand/...`):

| File | Use |
| --- | --- |
| `caliber-logo.svg` / `.png` | Main logo on light backgrounds |
| `caliber-logo-reverse.svg` / `.png` | Main logo on gunmetal or dark backgrounds |
| `caliber-logo-stacked*.svg` / `.png` | Square spaces |
| `caliber-logo-black.svg`, `-white.svg`, `-gunmetal.svg` | One color: forms, engraving, foil, on brass |
| `caliber-mark*.svg`, `caliber-mark-96.png` | The mark alone; the 96 px PNG is for email signatures |
| `caliber-app-icon.svg`, `caliber-app-icon-1024.png`, `caliber-avatar-800.png` | App icon and profile pictures |
| `caliber-og-1200x630.png`, `caliber-linkedin-cover-1584x396.png` | Link preview and LinkedIn cover |

The browser-tab icon, phone icon and home-screen settings come from `src/app/icon.svg`,
`apple-icon.png`, `favicon.ico` and `manifest.ts`. The header logo is `src/components/Logo.tsx`.

Colors: gunmetal `#1B1D21`, cartridge brass `#A8834C` (`#C9A46A` on dark), warm white `#FBFAF8`,
ink `#16181B`. Type: Archivo Expanded Bold for short headlines and the wordmark, Inter for everything else.
Keep the logo's clear space equal to the brass round's width, and never stretch, recolor or tilt it.

## Before the first real store

- [ ] Choose a texting provider that accepts firearm-business account notices, and point `SMS_WEBHOOK_URL` at it (or write an adapter in `src/lib/notify`).
- [ ] Confirm in writing that your billing processor accepts FFL customers.
- [ ] Terms of Service and Privacy Policy reviewed by a lawyer.
- [ ] Supabase: MFA on, point-in-time backups on, separate projects for testing and production.
- [ ] Add error monitoring (Sentry) and an uptime check.

## Next up (Stage 1 polish)

Online fee payment (after a payment processor is chosen), then Module 2: customer profiles.
