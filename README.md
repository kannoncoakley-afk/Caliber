# Caliber

Shop software for licensed firearms dealers: the transfer desk, service tickets,
inventory, the electronic bound book, reports and account security.

Customers book a transfer on the store's page, staff check packages in by scanning
the tracking number, customers get a notice and pick a pickup time, and staff
close the pickup with a counter checklist that won't release a firearm on a denied,
expired or early background check. Repairs and gunsmithing run on service tickets,
stock is tracked by item with a reason for every change, and owners get reports and
a full activity log. Stores that turn on the bound book get an A&D record that fills
itself in from that work: the pickup and the service return write where each firearm went.

## What's built

| Area | Where |
| --- | --- |
| Customer booking page, one per store | `src/app/s/[slug]` |
| Customer tracking page and pickup times | `src/app/t/[token]` (unguessable link) |
| Find anything: one search box on every staff page for customers (name, email, phone or its last four digits), firearms and items (serial, make, model, UPC, SKU), tracking numbers and record numbers (#57), across transfers, service tickets, inventory and the bound book, old records included; a scanned code that matches one record opens it; typing a page's name ("team", "new ticket") offers it | `src/app/dashboard/search`, `src/lib/search.ts`, `src/lib/search-data.ts` |
| Staff header: the search box, a store menu (switch store, Import, Team, Settings, Security, sign out) and the daily sections as tabs; on a phone it stays three short rows. Menus close on a click outside or Escape, and "/" jumps to search | `src/components/StaffHeader.tsx`, `src/components/HeaderKeys.tsx` |
| Dealer dashboard: check-in by scan, filters, search, pickup booking, counter checklist, reminders, cancel. Every open transfer is on the desk however many there are or however old, with those finished in the last 90 days. Any transfer opens at the top of the desk from search, the activity log or its bound book line, and stays open after you work on it | `src/app/dashboard` |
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
| Service tickets for repairs, gunsmithing, cleaning and installs: work log, parts from inventory, bound book line when a firearm is kept overnight, ID check on return, printable tag and claim stub, texts and email | `src/app/dashboard/tickets`, `src/lib/tickets.ts` |
| Customer service-order page with status and text on/off | `src/app/w/[token]` (unguessable link) |
| Inventory: items, stock changes with reasons, shelf counts, scan a barcode or serial to open, low and aged stock, lost or stolen alerts with the ATF steps, CSV export | `src/app/dashboard/inventory`, `src/lib/inventory.ts` |
| Reports for owners and managers: transfers, service work and stock over 30 days, 13 weeks or 12 months, compared with the period before | `src/app/dashboard/reports`, `src/lib/reports.ts`, `src/components/Charts.tsx` |
| Activity log for owners and managers: every change, sign-in and settings change, with filters and CSV export | `src/app/dashboard/activity`, `src/lib/activity.ts` |
| Two-step sign-in with an authenticator app, store rule to require it, owner reset for a lost phone, safety checklist | `src/app/dashboard/security`, `src/app/login/verify` |
| Forgot password and change password: an emailed link that works once, for an hour, in the browser that asked for it; the authenticator code first when the account has two-step sign-in; saving signs out every other device | `src/app/login/forgot`, `src/app/login/reset`, `src/app/auth/callback`, `src/lib/reset.ts` |
| Plain messages when a sign-up or reset email can't be sent, and an "Email Caliber support" line on the sign-in pages and in the store menu once `CONTACT_EMAIL` is set | `src/lib/auth-messages.ts`, `src/components/SupportLine.tsx` |
| Health check for an uptime monitor: `/api/health` answers 200 when the database answers, 503 when it doesn't | `src/app/api/health/route.ts` |
| Auto sign-out after a store-chosen idle time | `src/components/IdleGuard.tsx` |
| Install as an app: one click in Chrome and Edge, the steps on iPhone, iPad and Mac Safari, taskbar shortcuts, and a plain page when the internet is down | `src/components/InstallApp.tsx`, `src/lib/install.ts`, `src/app/manifest.ts`, `public/sw.js`, `public/offline.html` |
| Security headers, Content-Security-Policy, sign-in rate limits, security contact file | `next.config.ts`, `src/app/login/actions.ts`, `src/app/.well-known/security.txt` |
| A plain error page with Try again when a page can't be loaded, in place of an empty list or "Page not found" | `src/app/error.tsx`, `src/lib/supabase/paged.ts` |
| Electronic bound book (A&D record), turned on by the owner: lines filled in from transfers, service tickets and stock; the pickup and the service return record where the firearm went; a to-do list with ATF's deadlines over the store's business days; multiple handgun sale (Form 3310.4) alerts; linking a line brought forward from paper to its order; corrections that keep the original; search, print for ATF, a corrections report and the daily download | `src/app/dashboard/book`, `src/lib/book.ts`, `src/lib/book-data.ts`, `src/app/dashboard/settings/BookSection.tsx` |
| Demo stores for sales visits and staff training: weeks of sample orders, service tickets, stock and messages dated from today; never sends texts or emails; refill or delete from Settings | `src/lib/demo.ts`, `src/lib/demo-store.ts`, `src/app/dashboard/demo`, `src/app/dashboard/settings/DemoSection.tsx` |
| Import ("bring in your records"): firearms on hand into the bound book (brought forward) and inventory, tied together, and other stock into inventory, from Excel or CSV files made by a paper book, another program or a spreadsheet; every row checked before anything is written; nothing added twice; a close-out list for the old book, a report, and undo for stock | `src/app/dashboard/import`, `src/lib/import`, `src/lib/import-data.ts` |
| Database updates for all of the above | `supabase/migrations/0004_security_inventory_tickets.sql`, `supabase/migrations/0005_demo_stores.sql` (demo stores), `supabase/migrations/0006_bound_book.sql` (bound book), `supabase/migrations/0007_import.sql` (import) |

## Rules built into the code

- **Store separation.** Every row belongs to a store; Postgres row-level security
  blocks staff from reading or changing another store's data.
- **Texts never name a firearm.** Carriers filter firearm content. Templates use the
  order number only, and a test fails the build if a firearm word appears. Each store
  sets a "name used in texts" without firearm words.
- **Forward-only statuses.** Expected → arrived → scheduled → done. Closed transfers
  cannot reopen, and pickup requires all three checklist items.
- **The 4473 stays on paper.** Caliber records that ID and Form 4473 were confirmed, and the
  background check result and dates so it can stop an unsafe pickup. The 4473 itself stays in
  the store's files. The A&D bound book is kept in Caliber only when the owner turns it on
  (see Bound book below); until then it stays in the store's own book.
- **Pickup safety lock (27 CFR 478.102).** The database refuses to close a pickup when the
  background check was denied, is dated in the future, or is more than 30 days old (counted
  from the day after NICS was first contacted, ATF's method). A delayed check needs a proceed,
  unless the owner chose to release on the NICS transfer date, and then not before that date.
  A qualifying state permit replaces the check.
- **Service returns.** A firearm on a service ticket goes back only to the person who left it,
  after an ID check (enforced by the database). A firearm held overnight goes in the bound book:
  with Caliber's book on, it can't go back until it's logged, and the return writes the
  disposition; with the book off, the ticket shows the A&D reminder until staff mark it logged.
- **The bound book is permanent (27 CFR 478.125(e), ATF Ruling 2016-1).** Postgres refuses to
  delete a line or a correction. A line changes only by recording where the firearm went, once,
  or by an owner's or manager's correction with a reason, which keeps the values it replaced.
  Lines are numbered by the database in order and keep their number, store and entry time.
  Linking only fills an empty link to an order, ticket or item. The same serial number can't be
  on hand twice, dates can't be in the future, and a disposition can't come before the receipt.
- **Pickups write the book.** With the book on, a firearm must have its line before the pickup
  can be completed, and staff confirm the serial number against the line. Completing the pickup
  records the sale to the buyer, by address or by the 4473 number when the store files its
  4473s in number order.
- **Stock changes are recorded moves.** Stock changes only through a move with a reason (received,
  sold, used in a repair, damaged, lost or stolen, count correction). A serialized firearm is one
  item with quantity 0 or 1. Lost or stolen stock shows the ATF 48-hour reporting steps.
- **Two-step sign-in, enforced by the database.** When an owner requires it, Postgres itself
  refuses store data to a session that hasn't entered an authenticator code, so a bug in the app
  can't skip it. Anyone who has turned it on must enter a code at every sign-in.
- **Sign-ins are logged.** Sign-ins, right and wrong two-step codes, resets and auto sign-outs go
  in the activity log with the device and IP address.
- **A new password needs the email.** The reset page opens only from the emailed link, in the
  browser that asked for it, for that person and for an hour (a signed cookie), so someone at a
  counter computer left signed in can't change the password and lock its owner out. With two-step
  sign-in the code is needed too, and saving signs out every other device.
- **Owners and managers only.** Reports (sales, costs, stock value) and the activity log are
  hidden from clerks.
- **Nothing is deleted.** Transfers and tickets are cancelled, never deleted; items are archived;
  every change is in the audit log. The one exception is a demo store, which its owner can empty
  or delete, sample bound book included. A store is made as a demo or not and can never change,
  so this can't reach a real store.
- **Demo stores never send.** Texts, emails and staff invites from a demo store are never sent,
  and its customer pages say it's a demo. Sample customers use 555-01xx phone numbers and
  example.com emails, which belong to no one.
- **Texts only with consent.** A customer is texted only after opting in (the box on the
  booking page, the order page, or staff recording that they agreed). The exact words they
  agreed to, when and where are saved with the order, and opting out stops texts at once.
  Carriers check this wording: change it only in `src/lib/consent.ts`.
- **Never a partial list.** If Caliber can't read everything a page or download needs (a dropped
  connection, a database timeout), it says so and offers Try again. It never shows an empty or
  short list, a short bound book, a partial CSV or "Page not found" in its place, and a failed
  download isn't counted as the day's copy of the book. Pickups, service returns and stock sales
  that write the bound book stop with a plain message, and change nothing, when the book can't be
  checked. Lookups by a list of records go 50 at a time, so a busy desk never sends a request too
  long to deliver. A failed lookup of the store you belong to never sends you to set up a new store.
- **Terms on record.** Each store keeps the Terms version its owner accepted, when, and by whom.
  Bump `TERMS_VERSION` in `src/lib/legal.ts` when the Terms change; owners then accept again from the desk.

## Run it

1. Create a project at supabase.com (free tier is fine).
2. In the Supabase SQL editor, run each file in `supabase/migrations/` in number order (0001, then 0002, …). Run each one once.
   Never run the files in `supabase/tests/`: they're for local testing and fail in Supabase.
   An error saying something "already exists" or "is already in this database" means that
   update was run before. A run that stops with an error changes nothing: go on to the next file.
3. In Supabase, under Authentication, turn on email confirmation and make sure the authenticator
   app (TOTP) option for multi-factor authentication is on. Under URL Configuration, set the Site
   URL to the address Caliber runs at (http://localhost:3000 here, the live address in production)
   and add that address followed by `/**` to the Redirect URLs, so links in sign-up and password
   emails come back to Caliber.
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
  what staff are told when a notice goes out, fails or can't be sent, the bound book (business
  days and deadlines, the to-do list, multiple handgun sales, what a line and a disposition need,
  corrections, the download), the demo store's sample data (fake contacts only, dates in
  order, every status shown, stock never below zero, a sample book that follows the rules), and
  the import (reading Excel and CSV files in any encoding, matching columns, reading dates, money,
  serial numbers and UPCs a spreadsheet may have damaged, the checks on every row, finding what's
  already in Caliber, the batches sent, the reports and fix lists, and 50,000 rows in seconds),
  and Find anything (reading names, phone numbers however they're typed, codes and record
  numbers; that no search can change the shape of the database query; that every word must
  match; exact matches first; when a scan opens a record; and which pages each person is
  offered), and the password reset link (only for the person, browser and hour it was made for,
  and it can't be made or stretched by hand) and the messages for sign-up and reset emails.
- `npm run test:db`: starts a throwaway local Postgres, applies every migration, and checks
  store separation, numbering, status rules, the checklist rule, the audit log, that staff
  cannot delete transfers, invites and roles, the last-owner rule, rate limits, text consent
  records, Terms acceptance, two-step lockout, the owner reset, the pickup safety lock,
  ticket rules, stock moves, that one store can't touch another's stock or tickets, demo
  stores (only their owner can empty or delete one, and a real store can't be either), and the
  bound book (off until the owner turns it on, numbering, no edits or deletes, dispositions,
  corrections, links, downloads, and one store can't read or write another's book), and the
  import (owners and managers only, every row checked again by the database, a batch all or
  nothing, a row never written twice, links, undo, and the report).
  Needs Postgres installed locally.
- `npm run typecheck` and `npm run build`.
- GitHub runs all of the above on every push to `main`, on pull requests and every Monday
  (`.github/workflows/ci.yml`), plus `npm audit` for known vulnerabilities. A failed run sends
  an email; fix it before the next deploy.

## Find anything

The search box at the top of every staff page (press `/` to jump to it) looks through
transfers, service tickets, inventory and the bound book at once, including transfers the desk
no longer lists. Type a customer's name, email, phone number or its last four digits; a serial
number, make, model, UPC or SKU; a tracking number; or `#` and a number (`#57`) for that
transfer, ticket or bound book line. Every word must match somewhere, so `smith glock` narrows
things down. A scanned barcode, serial or tracking number that matches exactly one record opens
it, like scanning in Inventory. Click a customer's phone number in the results to see
everything for that number. Typing a page's name ("team", "new ticket", "import") offers the
page. Costs and notes aren't searched, and clerks aren't offered the pages only owners and
managers can open.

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
- Its bound book is on, with about 50 sample lines over four months: lines brought forward from
  a paper book, a correction, a line logged late, a possible multiple handgun sale, and two
  firearms on the desk not logged yet (one overdue), so the to-do list has something to show.

Needs database update 0005, and 0006 for the sample bound book.

## Bound book

Caliber can be the store's firearms acquisition and disposition (A&D) record, kept
electronically as ATF Ruling 2016-1 allows. The owner turns it on in Settings, under Bound
book, with the store's license number. Until then nothing changes for that store.

- **Switching from paper.** Bring the firearms still on hand forward from a file (see Import
  below), or log them one at a time with "Already in my old bound book" checked and where each
  one is in the old book. Caliber checks that box itself for anything received before the
  electronic book started. Then, for each one, write "Transferred to electronic record" and the
  date in the old book as its disposition (the import prints the list). Keep the old book.
- **Filling itself in.** An order that arrives, a service firearm kept overnight, and a firearm
  added to inventory each show "Log in bound book", with the line filled in from what staff
  already entered. A line brought forward with no link can be linked to its order: logging the
  order again finds the serial number and offers to link instead of writing it twice.
- **Where it went.** Completing a pickup records the sale; returning a service firearm records
  the return to its owner; selling a firearm from inventory opens its line to record the buyer.
  Anything else (back to the distributor, lost or stolen) is recorded from the line.
- **Deadlines.** The book's to-do list shows what isn't logged or disposed yet, with ATF's
  deadline (close of the next business day for a receipt, 7 days for a disposition), counting
  the days the store is open from its pickup hours. The desk shows the same on each order.
- **Multiple handgun sales.** Two or more handguns to the same person within five business days
  bring up a Form 3310.4 alert with the lines and the deadline.
- **For an inspection.** Search by serial, name, model or line number; Print for ATF lays the
  book out in ATF's columns, as corrected or as first written; Corrections lists every change
  with the old and new values, who made it and why.
- **Daily copy.** Owners and managers download a copy (CSV) each day the store is open and keep
  it at the store. The book page says when today's copy hasn't been downloaded.

Before a store relies on it, its attorney or ATF Industry Operations Investigator should look
over the setup; the store remains responsible to ATF for its records. Needs database update 0006.

## Import

Inventory, then Import a list (or Bound book, then Bring forward from a file). Owners and
managers only. Needs database updates 0006 and 0007.

1. **What.** Firearms on hand (into the bound book, inventory or both, tied together) or other
   stock (into inventory). For the bound book, say where the firearms are recorded now, such as
   "Paper bound book": each line says it was brought forward from there, with the page and line
   from the file, or its row.
2. **File.** Excel (.xlsx) or CSV, from a paper book typed up, another program's export or any
   spreadsheet. The file is read on the store's computer; only the rows imported are sent.
   Caliber finds the heading row, reads Windows, Mac and UTF-8 text (and asks when it has to
   guess), and picks the sheet. Blank templates are on the page.
3. **Columns.** Matched from the headings and the values under them, in the words of the bound
   book and of programs like FastBound; each one can be changed.
4. **Values.** Each different type, kind, condition and status in the file, with how it will be
   read.
5. **Check.** Every row goes through the same rules as one entered by hand, before anything is
   written. Rows already gone (a disposition in the file), already in Caliber, or repeated are
   left out; rows with something to fix are listed with the row, the column and what to fix,
   with a download of just those rows to fix and import again. A preview shows the lines as
   they'll be written.
6. **Import.** Sent in batches; each batch is checked again by the database and is all or
   nothing, and sending again never adds a row twice, so a lost connection loses nothing.

Afterwards the import's page has the close-out list for the old book (each firearm's new line
number and the disposition to write, ready to print or download), what each row brought in,
and a report. A stock import can be undone: its items are archived unless they've been sold,
received, adjusted or put in the bound book since. Bound book lines can't be undone; a mistake
is fixed with a correction, as with any line. Demo stores have a practice file.

## Deploy

Push to GitHub, import the repository in Vercel and add the same environment variables.
Links in texts, emails, invites and the booking link use `NEXT_PUBLIC_SITE_URL` when it is set,
and otherwise Vercel's production address (your own domain, once you add one in Vercel).
Until an email service is connected, the Team page says so and staff invites are sent by
copying the invite link.

Sign-up and password emails come from Supabase, not from Caliber's notices. Supabase's built-in
sender only emails the members of your Supabase team, about 2 an hour, so before the first store
signs up, set a custom email server under Authentication, then Emails, then SMTP Settings (the
same Postmark account works: server `smtp.postmarkapp.com`, port 587, the Server API token as both
user name and password). The email limit then starts at 30 an hour; change it under
Authentication, then Rate Limits. Under Authentication, then URL Configuration, the Site URL must
be the live address, with that address followed by `/**` in the Redirect URLs (add the new one
when you move to your own domain). Point an uptime monitor at `/api/health`.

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
- [ ] Supabase: a custom email server (SMTP) for sign-up and password emails, and the Site URL set to the live address (see Deploy).
- [ ] An uptime monitor on `/api/health`, and error monitoring (Sentry).
- [ ] Lawyer reviews what Caliber now keeps: staff sign-in IP addresses and devices, and background check results and dates.
- [ ] Lawyer, and if possible an ATF Industry Operations Investigator, reviews the bound book against 27 CFR 478.125 and ATF Ruling 2016-1 before the first store turns it on.
- [ ] Supabase Pro with daily backups before any store keeps its bound book in Caliber.
- [ ] Set `CONTACT_EMAIL` so stores see where to get help (sign-in pages and the store menu) and `/.well-known/security.txt` tells researchers where to report security problems.

## Roadmap

Next:

1. **Customer records.** One profile per customer across transfers, tickets and purchases, with their text consent history.
2. **Shelf labels.** Print barcode labels for stock, including what an import brought in.
3. **Hide costs from clerks.** Clerks see prices and stock but not cost or margin.
4. **Special orders and layaway.** Deposits, balances, due dates and reminders.

Later:

- Speed for very large stores: the database checks store membership row by row, about half a
  second per 10,000 records a page reads. A database update can make it one check per request
  before any store has tens of thousands of records in one place.
- Consignment: items sold for customers, with payouts.
- Distributor catalog feeds: prices and availability, and ordering from them.
- Online fee payment, then a point of sale, once a firearms-friendly payment processor is signed.
- Online store with ship-to-dealer.
- Electronic Form 4473: only after a lawyer's review, since ATF has specific requirements for
  electronic records.
