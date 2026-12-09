# Caliber

Shop software for licensed firearms dealers: the transfer desk, service tickets,
inventory, reports and account security.

Customers book a transfer on the store's page, staff check packages in by scanning
the tracking number, customers get a notice and pick a pickup time, and staff
close the pickup with a counter checklist that won't release a firearm on a denied,
expired or early background check. Repairs and gunsmithing run on service tickets,
stock is tracked by item with a reason for every change, and owners get reports and
a full activity log.

## What's built

| Area | Where |
| --- | --- |
| Customer booking page, one per store | `src/app/s/[slug]` |
| Customer tracking page and pickup times | `src/app/t/[token]` (unguessable link) |
| Dealer dashboard: check-in by scan, filters, search, pickup booking, counter checklist, reminders, cancel | `src/app/dashboard` |
| Store settings: text name, ship-to details, fee, storage days, time zone, pickup hours | `src/app/dashboard/settings` |
| CSV export of all transfers and service tickets, for owners and managers | `src/app/dashboard/export`, `src/app/dashboard/tickets/export` |
| Walk-in transfers entered by staff | `src/app/dashboard/new` |
| Team: invite staff by email or a copied link, roles, remove people | `src/app/dashboard/team`, `src/app/invite/[token]` |
| Copy buttons for the customer booking link (on the desk) and staff invite links | `src/components/CopyLink.tsx`, `src/lib/links.ts` |
| Sending an update by hand: on each open order and service ticket, Copy link, Copy message (the same words Caliber would send) and, on a phone, Text from this phone | `src/components/SendYourself.tsx`, `src/lib/transfers.ts`, `src/lib/ticket-notices.ts` |
| Honest notice results: while texts or email aren't connected, the desk says so, nothing is recorded as sent, and staff are told who wasn't notified | `src/lib/notify/outcome.ts` |
| Desk check that customers can open their pages, with the cause and the fix when they can't | `src/lib/customer-pages.ts`, `src/lib/supabase/keys.ts`, `src/components/CustomerPagesWarning.tsx` |
| Notes and message history on each order | `src/app/dashboard` |
| Spam limits on the public booking and pickup forms | `src/lib/ratelimit.ts` |
| Staff sign-in and store setup | `src/app/login`, `src/app/setup` |
| Database, per-store security, status rules, audit log | `supabase/migrations/0001_init.sql` |
| Notices by text and email with swappable providers | `src/lib/notify` |
| Text opt-in: booking page box, staff-recorded consent, customer on/off from the order page | `src/lib/consent.ts`, `supabase/migrations/0003_consent_terms.sql` |
| Terms acceptance at store setup and from the desk; Terms, Privacy and Texting pages | `src/lib/legal.ts`, `src/app/terms`, `src/app/privacy`, `src/app/texting` |
| Pickup safety on the counter form: background check result and dates, 30-day limit, denial lock, delayed-check rule, age and residency on the ID line | `src/lib/safety.ts`, `src/app/dashboard` |
| Service tickets for repairs, gunsmithing, cleaning and installs: work log, parts from inventory, bound-book reminder, ID check on return, printable tag and claim stub, texts and email | `src/app/dashboard/tickets`, `src/lib/tickets.ts` |
| Customer service-order page with status and text on/off | `src/app/w/[token]` (unguessable link) |
| Inventory: items, stock changes with reasons, shelf counts, scan a barcode or serial to open, low and aged stock, lost or stolen alerts with the ATF steps, CSV export | `src/app/dashboard/inventory`, `src/lib/inventory.ts` |
| Reports for owners and managers: transfers, service work and stock over 30 days, 13 weeks or 12 months, compared with the period before | `src/app/dashboard/reports`, `src/lib/reports.ts`, `src/components/Charts.tsx` |
| Activity log for owners and managers: every change, sign-in and settings change, with filters and CSV export | `src/app/dashboard/activity`, `src/lib/activity.ts` |
| Two-step sign-in with an authenticator app, store rule to require it, owner reset for a lost phone, safety checklist | `src/app/dashboard/security`, `src/app/login/verify` |
| Auto sign-out after a store-chosen idle time | `src/components/IdleGuard.tsx` |
| Install as an app: one click in Chrome and Edge, the steps on iPhone, iPad and Mac Safari, taskbar shortcuts, and a plain page when the internet is down | `src/components/InstallApp.tsx`, `src/lib/install.ts`, `src/app/manifest.ts`, `public/sw.js`, `public/offline.html` |
| Security headers, Content-Security-Policy, sign-in rate limits, security contact file | `next.config.ts`, `src/app/login/actions.ts`, `src/app/.well-known/security.txt` |
| Demo stores for sales visits and staff training: weeks of sample orders, service tickets, stock and messages dated from today; never sends texts or emails; refill or delete from Settings | `src/lib/demo.ts`, `src/lib/demo-store.ts`, `src/app/dashboard/demo`, `src/app/dashboard/settings/DemoSection.tsx` |
| Database updates for all of the above | `supabase/migrations/0004_security_inventory_tickets.sql`, `supabase/migrations/0005_demo_stores.sql` (demo stores) |

## Rules built into the code

- **Store separation.** Every row belongs to a store; Postgres row-level security
  blocks staff from reading or changing another store's data.
- **Texts never name a firearm.** Carriers filter firearm content. Templates use the
  order number only, and a test fails the build if a firearm word appears. Each store
  sets a "name used in texts" without firearm words.
- **Forward-only statuses.** Expected → arrived → scheduled → done. Closed transfers
  cannot reopen, and pickup requires all three checklist items.
- **Not the compliance record.** Caliber records that ID and Form 4473 were confirmed, and the
  background check result and dates so it can stop an unsafe pickup. The 4473 itself and the
  A&D bound book stay in the store's compliance system.
- **Pickup safety lock (27 CFR 478.102).** The database refuses to close a pickup when the
  background check was denied, is dated in the future, or is more than 30 days old (counted
  from the day after NICS was first contacted, ATF's method). A delayed check needs a proceed,
  unless the owner chose to release on the NICS transfer date, and then not before that date.
  A qualifying state permit replaces the check.
- **Service returns.** A firearm on a service ticket goes back only to the person who left it,
  after an ID check (enforced by the database). A firearm held overnight brings up the A&D
  bound-book reminder until staff mark it logged.
- **Stock changes are recorded moves.** Stock changes only through a move with a reason (received,
  sold, used in a repair, damaged, lost or stolen, count correction). A serialized firearm is one
  item with quantity 0 or 1. Lost or stolen stock shows the ATF 48-hour reporting steps.
- **Two-step sign-in, enforced by the database.** When an owner requires it, Postgres itself
  refuses store data to a session that hasn't entered an authenticator code, so a bug in the app
  can't skip it. Anyone who has turned it on must enter a code at every sign-in.
- **Sign-ins are logged.** Sign-ins, right and wrong two-step codes, resets and auto sign-outs go
  in the activity log with the device and IP address.
- **Owners and managers only.** Reports (sales, costs, stock value) and the activity log are
  hidden from clerks.
- **Nothing is deleted.** Transfers and tickets are cancelled, never deleted; items are archived;
  every change is in the audit log. The one exception is a demo store, which its owner can empty
  or delete. A store is made as a demo or not and can never change, so this can't reach a real store.
- **Demo stores never send.** Texts, emails and staff invites from a demo store are never sent,
  and its customer pages say it's a demo. Sample customers use 555-01xx phone numbers and
  example.com emails, which belong to no one.
- **Texts only with consent.** A customer is texted only after opting in (the box on the
  booking page, the order page, or staff recording that they agreed). The exact words they
  agreed to, when and where are saved with the order, and opting out stops texts at once.
  Carriers check this wording: change it only in `src/lib/consent.ts`.
- **Terms on record.** Each store keeps the Terms version its owner accepted, when, and by whom.
  Bump `TERMS_VERSION` in `src/lib/legal.ts` when the Terms change; owners then accept again from the desk.

## Run it

1. Create a project at supabase.com (free tier is fine).
2. In the Supabase SQL editor, run each file in `supabase/migrations/` in number order (0001, then 0002, …). Run each one once.
   Never run the files in `supabase/tests/`: they're for local testing and fail in Supabase.
3. In Supabase, under Authentication, turn on email confirmation and make sure the authenticator
   app (TOTP) option for multi-factor authentication is on.
4. Copy `.env.example` to `.env.local` and fill in the Supabase URL and keys.
5. `npm install`, then `npm run dev`, and open http://localhost:3000.
6. Create an account, set up a store, then open `/s/<your-link>` to book a test transfer.

Until you set `NOTIFY_SMS_PROVIDER` and `NOTIFY_EMAIL_PROVIDER`, notices only print to the
terminal (or Vercel's logs). They're recorded as "not sent", the desk shows a note saying
automatic texts and emails are off, and staff send updates themselves with Copy message.

The Terms, Privacy and Texting pages show "Caliber" and send questions to the store until
you set `LEGAL_NAME` (the LLC's exact name) and `CONTACT_EMAIL` (a public business address)
in Vercel. Redeploy after setting them. The pages are drafts until your lawyer reviews them.

## Tests

- `npm test`: notice wording, text consent rules, pickup time math, phone numbers, CSV export,
  the background check rules, dates and money, two-step and device helpers, the security
  headers, inventory and ticket rules, the ticket export, activity log wording, the report math,
  the install offer, the service worker, the links Caliber sends, the secret-key check, and
  what staff are told when a notice goes out, fails or can't be sent, and the demo store's
  sample data (fake contacts only, dates in order, every status shown, stock never below zero).
- `npm run test:db`: starts a throwaway local Postgres, applies every migration, and checks
  store separation, numbering, status rules, the checklist rule, the audit log, that staff
  cannot delete transfers, invites and roles, the last-owner rule, rate limits, text consent
  records, Terms acceptance, two-step lockout, the owner reset, the pickup safety lock,
  ticket rules, stock moves, that one store can't touch another's stock or tickets, and demo
  stores (only their owner can empty or delete one, and a real store can't be either).
  Needs Postgres installed locally.
- `npm run typecheck` and `npm run build`.
- GitHub runs all of the above on every push to `main`, on pull requests and every Monday
  (`.github/workflows/ci.yml`), plus `npm audit` for known vulnerabilities. A failed run sends
  an email; fix it before the next deploy.

## Demo store

For sales visits and staff training. In Settings, under Demo store, give it a name and press
Make a demo store. It opens with about 40 transfers, 11 service tickets and 24 stock items
spread over the last three months, so every screen and report has something to show. Use the
store switcher at the top to go back to your real store.

- Before a visit, open the demo store's Settings and put the shop's name in Store name and
  Name used in texts, so they see their own name.
- Press Refill in its Settings the morning of a visit, so the dates are fresh ("arrived today").
- Nothing in a demo store is ever sent. Do things in front of the shop (check in, mark arrived,
  book a pickup) and the desk shows the message the customer would have received.
- Delete it from its Settings when you're done. You can have 3 at a time.
- The Activity page lists the sample data at the time it was loaded, not at the sample dates,
  because the activity log can't be backdated.

Needs database update 0005.

## Deploy

Push to GitHub, import the repository in Vercel and add the same environment variables.
Links in texts, emails, invites and the booking link use `NEXT_PUBLIC_SITE_URL` when it is set,
and otherwise Vercel's production address (your own domain, once you add one in Vercel).
Until an email service is connected, the Team page says so and staff invites are sent by
copying the invite link.

Customer pages (booking, transfer and repair status) read the database with
`SUPABASE_SERVICE_ROLE_KEY`; staff pages don't. If that key is missing or wrong, customers see
"Page not found" while the desk works. The desk checks this on every load and shows the cause
and the fix. Database errors on customer pages are also written to Vercel's logs.

## Installing on a shop's computer

Caliber stays a website, so there is nothing to download or update. Installed, it gets its own
icon and window and opens straight to the desk.

- **Chrome or Edge (Windows or Mac):** sign in, then click **Install** on the card in the bottom
  right corner. No card (someone chose Not now, or it's already installed)? Use the install icon
  at the right end of the address bar.
- **iPhone or iPad:** Share, then Add to Home Screen. The Home Screen app keeps its own sign-in,
  so sign in once more there.
- **Mac Safari 17 or later:** File, then Add to Dock.
- Firefox can't install websites as apps; use Chrome or Edge.
- Right-click the taskbar or Dock icon for New transfer, New ticket and Inventory (they open the
  first store).

`public/sw.js` (the service worker) never stores pages or records. It only lets Chrome and Edge
offer the install dialog and shows `public/offline.html` when the internet is down; that page
reloads by itself once the connection is back. To switch it off, follow the comment at the top
of `public/sw.js`.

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

The browser-tab icon, phone icon and installed-app settings come from `src/app/icon.svg`,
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
- [ ] Lawyer reviews what Caliber now keeps: staff sign-in IP addresses and devices, and background check results and dates.
- [ ] Set `CONTACT_EMAIL` so `/.well-known/security.txt` tells researchers where to report security problems.

## Roadmap

Next:

1. **Customer records.** One profile per customer across transfers, tickets and purchases, with their text consent history.
2. **Inventory import and labels.** Bring stock in from a spreadsheet (CSV) and print barcode labels for the shelf.
3. **Hide costs from clerks.** Clerks see prices and stock but not cost or margin.
4. **Special orders and layaway.** Deposits, balances, due dates and reminders.

Later:

- Consignment: items sold for customers, with payouts.
- Distributor catalog feeds: prices and availability, and ordering from them.
- Online fee payment, then a point of sale, once a firearms-friendly payment processor is signed.
- Online store with ship-to-dealer.
- Sync with an electronic bound book (such as FastBound). The bound book stays the legal record.
- Electronic Form 4473 and A&D bound book: only after a lawyer's review, since ATF has specific
  requirements for electronic records.
