# ORION AQUATICS — System Architecture (as built)

Status: reflects branch `feature/ops-expansion`. Everything below describes code that exists in this repo. Items not built are listed under **Known gaps**. Route-level detail and the role/capability matrix are generated from code into [`API.md`](./API.md) (`npm run docs:gen`).

## 1. Overview

A multi-branch swimming-academy platform with three user populations: parents (client portal), coaches, and administrative staff (branch finance admin, general manager, owner, superadmin).

| Layer | Technology |
|---|---|
| Client | React 19, Vite, Tailwind v4, react-router-dom 7, PWA (vite-plugin-pwa), IndexedDB offline queue |
| Server | Express in `server.ts`, run with tsx |
| Database | PostgreSQL via Drizzle ORM (node-postgres); extra constraints/triggers in `db/hardening.sql` |
| Auth | Firebase Auth (Google sign-in); server verifies ID tokens with firebase-admin |
| Shared logic | `src/shared/*` — pure TypeScript used by both server and client (and by unit tests) |

### Repository layout
```
server.ts                 Express app, all routes, middleware, surface split
src/db/schema.ts          Drizzle tables
src/db/seed.ts            Reference data, ROLE_CAPABILITIES, optional demo data
src/db/index.ts           Pool config (SQL_* env)
db/hardening.sql          Constraints, exclusion constraint, immutability/audit triggers
src/shared/               paymentChannel, slots, calendar, formTemplates (pure logic)
src/lib/                  firebase (incl. staff MFA), authContext, surface
src/components/           Shells (nav per role), CalendarBoard, MfaGate
src/pages/{parent,coach,admin,staff}/   screens
tests/logic.test.ts       unit checks
tests/e2e/                API e2e against a real Postgres (+ firebase-admin stub)
scripts/gen-api-docs.ts   generates docs/API.md
```

## 2. Two surfaces, one system

Staff pages must not be reachable from the public client site, yet must share the same backend and data.

- `STAFF_HOSTS` (comma-separated hostnames) lists staff hostnames. Any other `Host` is the **client surface**.
- On the client surface: `/staff`, `/admin`, `/superadmin`, `/coach` pages and `/api/(staff|admin|superadmin|coach)` return **404**; `switch-role` to a non-parent role is 404; role switchers are not rendered.
- On the staff surface: `/` redirects to `/staff` (the in-house sign-in portal), which links back to the client portal via `CLIENT_URL`.
- `GET /api/public/surface` returns `{surface, clientUrl}` (`clientUrl` is withheld on the client surface).
- If `STAFF_HOSTS` is unset the surface is "combined" (local dev); production logs a warning.
- Security headers on all responses: nosniff, X-Frame-Options DENY, Referrer-Policy, HSTS (prod), `Cache-Control: no-store` on `/api/`.

**Important:** this is exposure reduction based on the Host header, **not authentication**. Real protection is the server-side checks in §3. Your reverse proxy must pass the original `Host` through. Add the staff hostname to Firebase *Authorized domains*.

## 3. Identity, roles, access control

- Roles: `parent`, `coach`, `branch_finance_admin`, `general_manager`, `owner`, `superadmin`. A user has memberships (`core_memberships`) per branch (venue = `core_branches` row: KAREN, RONGAI).
- Org-wide roles: superadmin, owner, general_manager. Others are scoped to their venue(s).
- Capabilities come from `ROLE_CAPABILITIES` in `src/db/seed.ts`; every route checks a capability and then venue scope. See `API.md` for the matrix.
- **Staff MFA:** the server accepts staff only if the Firebase token carries `firebase.sign_in_second_factor`. The staff portal implements TOTP sign-in and enrollment. This requires **Firebase Identity Platform with TOTP MFA enabled**. It has not been exercised against real Firebase. `MFA_DEV_BYPASS` exists for dev only and is ignored when `NODE_ENV=production`.
- **Approvals:** staff below Owner never approve their own proposal or their own family: payment methods, waivers, discounts, payment reversals, assisted sign-ups. Owner and Superadmin may (`approvesOwnWork`), because a one-person academy has no second approver. Self-activated payment methods are audited as `PAYMENT_CHANNEL_SELF_ACTIVATED`; every decision names who made it. `ALLOW_SINGLE_ADMIN_APPROVAL=true` extends this to all admins.
- **User management (superadmin, `/superadmin/users`):** list/search every account, add staff by Google email, change role/venue, deactivate/reactivate, delete. Superadmin routes require MFA. `users.status` (`active|disabled|deleted`) is checked in `requireAuth` on every request, so deactivation is immediate even while the person's token is valid; the identity provider account is also disabled/deleted best-effort (the result is reported). **Delete = anonymise:** name, email, phone numbers and sign-in are removed and the household is closed; invoices, payments, signed forms, swimmers and audit history are kept. Needs a typed-email confirmation, a reason, and an explicit acknowledgement if the family owes money. Self-deactivation/deletion is refused. Parent accounts are created by sign-up or admin-assisted onboarding, not here.
- **Audit:** `ops_audit_logs` is append-only (DB trigger refuses UPDATE/DELETE). Medical record views, attendance corrections, payment-channel decisions, form views are logged.

## 4. Data model (by domain)

- **Identity/org:** `users`, `core_branches`, `core_memberships`
- **Academy:** `academy_programmes`, `academy_packages`, `training_groups`, `academy_assessments`
- **CRM:** `crm_accounts`, `crm_swimmers`, `crm_swimmer_medical_info`, `crm_consents`, `crm_signed_forms`
- **Legacy training:** `training_sessions`, `training_attendance`
- **Billing:** `billing_price_overrides`, `billing_invoices` (immutable once issued), `billing_payment_submissions`, `billing_venue_fees` (pool charges), `billing_payment_channels`
- **Commerce / events / comms:** `commerce_products`, `commerce_orders`, `events_galas`, `events_registrations`, `comms_preferences`, `comms_broadcasts`
- **Payments staging:** `daraja_staging` (no live Daraja webhook exists in this repo)
- **Operations (new):** `ops_slots`, `ops_slot_bookings`, `ops_attendance_log`, `ops_calendar_events`; `ops_audit_logs`

**Tuition pricing:** flat KES 3,600 per weekly session (1–5 sessions), see `src/shared/fees.ts` and `SQUAD_PATHWAY.md`. Billing runs use the account's package × swimmers.

**Rule:** pool (venue) charges never join to Orion receivables; they are paid directly to the venue.

## 5. Payment methods (configurable)

`billing_payment_channels`: `branch_id` NULL = organisation default; a venue's own row replaces the default of the same type. Types: `till`, `paybill`, `send_money` (phone and registered name) and `bank`. One active and one pending per type and scope (partial unique indexes). New details need a second approver; showing or hiding approved details (`visible`) is one tap and audited. Families see every visible method (`GET /api/parent/payment-channel`, `channels`), rendered by `buildPaymentInstructions`.

Payments are matched by the confirmation code the family submits, verified by a finance admin. A code can be used once, across training payments and shop orders.

## 5b. Admin-configurable settings

Everything below is editable by admins in the staff portal (`/admin/settings`, `/admin/shop`, `/admin/slots`), validated in `src/shared/config.ts`, and audited in `ops_audit_logs`. Nothing is hard-coded on the public site: it reads `GET /api/public/catalog`.

| Setting | Where | Who (capability) | Notes |
|---|---|---|---|
| Fee tiers (sessions/week → KES/month) | Settings → Fees | owner, general manager, superadmin (`config:pricing`) | One price per tier, applied to every programme (`academy_packages`). Removed tiers are hidden from new sign-ups; issued invoices never change. |
| Recommended sessions per week | Settings → Fees | `config:pricing` | `org_settings`. A recommendation, never a requirement. |
| Venues | Settings → Venues | owner, superadmin (`config:venues`) | Every squad runs at every venue (sign-up does not separate squads by branch). New venue is created with the three standard squads and current fee tiers. Deactivating hides it publicly and blocks new slots; history is kept. |
| Pool charges | Settings → Pool charges | org-wide roles; venue admins for their own venue (`config:pool_charges`) | `billing_venue_rates`. Shown only to signed-in families (sign-up step 4 and the Payments statement via `GET /api/parent/pool-charges`), never on the public site or in `/api/public/catalog`. Paid to the venue; **never** part of Orion receivables. Per-account charge generation is not built. |
| Training days/times | Slots | `ops:slots_manage` | The day picker reads active slots after sign-in. Training days and times are never public: not on the landing page and not in `/api/public/catalog`. Venues stay public. |
| Products: add / price / remove | Shop | org-wide roles (`shop:manage_catalog`) | Remove is a soft delete (`active=false`), past orders are kept. Checkout always charges the current DB price. |
| Product stock | Shop | `admin:shop`, own venue only | Per size per venue. |
| Events, galas & camps | Events | `admin:events`; venue admins for their own venue | Nothing is seeded: an event shows on the landing page, parent portal and calendar only once an admin adds it. Every card field is editable (title, type, date, venue, fee, capacity, ages, open-to squads, description, transport notes). Remove is soft (`active=false`, registrations and invoices kept) and reversible; past events are hidden publicly; registration refuses full, removed or past events. |

## 6. Slots (all venues, all programmes)

`ops_slots`: recurring weekly pool time per venue + programme (day, start/end, lanes, capacity, validity dates, status).
- **Lane clash** is prevented in the application *and* by a Postgres exclusion constraint `ex_slot_lane_clash` (same venue, day, overlapping time, lanes and date range; closed slots excluded). Needs `btree_gist`.
- **Bookings** (`ops_slot_bookings`): row-locked (`FOR UPDATE`) so concurrent bookings cannot exceed capacity; overflow goes to a waitlist; cancellation auto-promotes. A swimmer cannot hold overlapping slots anywhere. Only accounts in approved/assessment_booked/placed/active can book.
- Staff scope: `ops:slots_view` (coaches, read) / `ops:slots_manage` (admins, own venue unless org-wide).

## 7. Attendance log

`ops_attendance_log`, unique per (slot, date, swimmer). Statuses validated by DB CHECK.
- Coach (`attendance:record`): record today and the previous 7 days; cannot change an entry once its day has passed; no drop-ins.
- Admin (`attendance:edit`): correct any past date up to today with a reason (≥3 chars); add drop-ins. Every correction is audited.
- Nobody records for the future. A *closure* calendar event on that venue/day blocks attendance (409).
- CSV export (`format=csv`) neutralises formula injection. Dates use Africa/Nairobi.

## 8. Training & competition calendar

`ops_calendar_events` (training, competition, assessment, camp, meeting, holiday, closure; audience everyone|staff). `GET /api/calendar` merges events + expanded recurring slots + `events_galas`; closures cancel that day's training. Parents see their venue and org-wide events and their swimmers' booked slots marked "mine"; staff see all venues but edit only their own; org-wide events are editable only by org-wide roles. Range clamped to 92 days. Shown as a "Coming up" panel on parent, coach and owner dashboards and as a full month/agenda page for every role.

## 9. Digital forms, e-signature, assisted onboarding

Registration, medical and consent-agreement templates (`src/shared/formTemplates.ts`, versioned) are completed in-app with a stylus/finger signature (PNG data URL) and stored immutably in `crm_signed_forms`. Minors require a parent/guardian signer. Parents and authorised admins can view signed forms; viewing medical forms is audited. Admin-assisted onboarding lets staff capture on behalf of a client with an explicit "presence confirmed" flag. **These routes were not covered by the e2e suite.**

## 10. Database hardening

Applied after schema push (`db/hardening.sql`, idempotent): immutable invoices and signed forms, append-only audit log, unique M-Pesa refs, payment-channel and slot CHECKs, lane-exclusion constraint, booking/attendance/calendar constraints. It aborts with a clear message if duplicate M-Pesa refs exist.

## 11. Offline / PWA

Service worker precaches the app shell; attendance changes queue in IndexedDB and sync (`/api/coach/attendance/sync`, venue-checked, returns `rejectedCount`). Note: staff route JS chunks are precached on client devices (visible, contains no secrets).

## 12. Testing

- `npm run test:logic` — 24 pure-logic checks.
- `bash tests/e2e/run.sh` — creates a throwaway database, pushes schema, applies hardening, boots the server with a firebase-admin stub, runs 22 API scenarios. **Refuses to run unless `SQL_DB_NAME` ends in `_test`.** The stub lives only under `tests/`; no auth bypass exists in product code.
- `npx tsc --noEmit`, `npx vite build`.

## 13. Known gaps / technical debt

- No rate limiting or CSP header.
- Staff MFA flow untested against real Firebase; forms/assisted onboarding lack e2e tests.
- Two attendance systems coexist (legacy `training_attendance` per group session vs `ops_attendance_log` per slot); consolidation pending.
- Media-consent form not built.
- Renewal requests and other notices appear in the portal only; no SMS, WhatsApp or email provider is connected.
- When a plan ends the place is kept until staff release it (Slot Picks lists these).
- Staff see calendars of all venues (read).
- No live Daraja webhook; Till reconciliation is manual.
- Firebase vs Supabase decision is open (Firebase is what is implemented).

## 14. Decisions (ADR summary)

| # | Decision | Reason |
|---|---|---|
| 1 | Single backend, two host-based surfaces | Seamless linking, no data duplication; Host split is only exposure reduction |
| 2 | Payment channel is data, maker–checker | Money routing must be changeable without deploys yet not by one person |
| 3 | Constraints in Postgres, not only code | Clashes/immutability hold under concurrency and bugs |
| 4 | Shared pure logic in `src/shared` | Same rules client/server; unit-testable |
| 5 | Test stub confined to tests | No auth bypass in product code |

## Onboarding pipeline (one source of truth)

1. **Sign up** (5 steps, no OTP; the Google account already proves the email). `POST /api/parent/onboarding`. Health is an explicit yes/no per swimmer and is never assumed.
2. **Sign documents.** Forms arrive pre-filled (`buildPrefill`). One signature may cover the consent agreement of several under-18 siblings; medical forms are always one per swimmer. Health details already reported are carried into the form, so skimming it cannot erase them.
3. **Approve.** One tap, no reason needed. Blocked, with the reason on screen, while documents are missing or when the admin owns or assisted the account (Owner and Superadmin are exempt from the second rule; audited). Asking for information or rejecting needs a message, which the parent reads.
4. **Assess, or waive.** `POST /api/admin/assessments/schedule` (rebooking moves the booking), `POST /api/admin/swimmers/:id/place` (`waive: true` with a reason). Placement is one locked transaction and needs an approved account and that swimmer's signed forms.

The stage a parent sees is derived by `onboardingStage()` in `src/shared/onboarding.ts` from the account decision and every swimmer. It is not stored, so it cannot fall out of step with what an admin did.

### Admin change -> where the family sees it
| Admin action | Parent sees it on |
|---|---|
| Approve, ask for info, reject | Home, Sign-up & swimmers |
| Book, assess, waive, place | Home swimmer card, progress bar |
| Health information edited | Health |
| Attendance marked | Home swimmer card |
| Slot confirmed, moved, declined, re-timed or closed | Home notices, Training days, Calendar |
| Special or private session, charge, waiver | Home notices, Payments, Calendar |
| Calendar entry, event, flyer | Calendar, Events |
| Invoice issued, payment verified, discount approved | Payments, balance |
| Paybill / Till activated | Payments |
| Notice published | Home |
| Order status, products | Shop |
| Fees, squads, venues, pool charges | Sign-up, Payments |

Screens refresh on return to the app and every 30 seconds while open.

## Plans, training days and balances

All prices come from `src/shared/billing.ts` and are recalculated on the server; the screen sends back the total it showed, and a different total is refused (409) instead of charged.

- **Plan** (`billing_subscriptions`): one swimmer, N sessions a week, 1 to `maxMonths` months. N is the number of days picked. A database exclusion constraint stops two plans overlapping, so nobody is billed twice.
- **Part months** (`monthCharge`): a month is the package price only when training covers every week of it. If the client joins later, or the sessions start in week 2, 3 or 4 or stop early, the sessions are counted × `sessionRateKes` (Settings, Fees), never more than the package price. Pool closures and sessions already started are not counted. The same rule prices new plans, renewals, added days and billing runs. If no session is left in the first month, the first paid month is the next one.
- **Upgrade:** the difference to the higher package, in full before day `upgradeHalfFromDay` and half from that day, plus the full difference for later months already bought. In the joining month never dearer than the added sessions. Swapping or dropping days is free.
- **Renewal:** offered from a month before the end; a notice goes out `renewalNoticeDays` before.
- **Before approval** picks are only a wish (`crm_swimmers.plan_wish`). Approving the account books and charges them. A session that filled up meanwhile never blocks approval: the family is asked to pick again.
- **Capacity:** slots are locked in id order, then counted, so the last place is sold once. Families see Recommended / Almost full / Full, never numbers.
- **Slot Picks:** picks hold the place as `awaiting`; staff confirm, move or decline, and the family is told.
- **Billing runs** only cover swimmers who hold days without a plan, and give them a one-month plan.
- **Balance** = charges − payments − approved waivers − credit. A payment settles the chosen charge, then the oldest; the rest is credit and is used on the next charge. Pool charges are never part of it.
- **Waivers** need two people, unless Owner or Superadmin decides. Families see the amount, never the reason.

## Authority matrix

`src/shared/authority.ts` lists every permission, who may ever hold it, and whether it is sensitive. Order of decision: superadmin (always yes) → exception for the person (`core_memberships.grants`) → role setting (`core_role_grants`) → built-in default. The "who may ever hold it" limit applies last, so even a row written straight to the database cannot give a coach a money approval. It is read on every request, so taking a permission away works at once. Only a superadmin with MFA can change it; every change is audited.

## Route modules

New routes live in `src/server/*.ts` and are registered by `server.ts` with a small `Deps` object (guards, audit helper). Business rules shared with the browser stay in `src/shared`.

## Client access by Google email

Staff open an account against the client's Google email (`Help a client sign up`). Until that person signs in, the owner is an invitation (`users.uid = pending:<email>`); the first sign-in with a verified matching email claims it. Gmail spellings (dots, `+tag`) count as one account (`emailKey`).

- If the client had already signed in, their empty account is filled in. An account with real data is never overwritten.
- `PUT /api/admin/accounts/:id/access` changes the email. Before the first sign-in any admin with `admin:client_access` can correct it. Afterwards it needs an organisation-wide role and a reason, and the previous sign-in loses the account at once. Nobody can give an account to themselves. All changes are audited.
- No message is sent automatically: staff share the ready-made text by WhatsApp or email. The link uses `CLIENT_URL`.

## Shop and joining t-shirts (`src/server/shop.ts`)

- **Shop orders** are paid on their own. They create no invoice and never touch the training balance. Steps: placed, Orion calls (`called_at`), payment recorded with a reference (`shop:take_payment`), ready, handed over. Handing over is refused until paid. An item can be for a swimmer or an adult (`swimmerId: null`). Orders made before this change keep their invoice.
- **Joining t-shirt:** products ticked "Joining t-shirt" are offered at sign-up, one per new swimmer. The choice and its price wait in `crm_swimmers.kit_wish`; approval turns it into an order (`kind = 'joining'`) with an invoice on the balance. Handing over is refused while the family owes anything. With no ticked product the step does not appear.

## Pool charge tracking (`src/server/poolFees.ts`)

Staff only (`pool:tracking`). `pool_fee_logs` records what families say they paid the pool: upfront days or a single day. `poolLedger` matches upfront days to the attendance register: one pool day per date marked present or late, from the first day covered. Entries are removed with a reason, never deleted. Nothing here reads or changes an Orion balance. Families see only the reminder and how many training days their plan has left.

## Club policies (`src/server/policies.ts`)

`src/shared/policies.ts` holds the first draft. Staff with `policies:manage` edit and publish it. Each publish stores a new version with the prices of that moment, notifies every family and asks them to read it (`policy_reads`). If prices in Settings change later, staff are told to publish again; the published text never changes by itself.

## Deposits, paid sessions, absences and rollovers (`src/server/training.ts`, `src/shared/standing.ts`)

All figures are in Settings, Billing rules: deposit (50%), days to pay the rest (14), rollover share (40%), and whether only paid sessions can be attended.

- **Charge by month:** each subscription charge keeps what it covers in `billing_invoices.plan_json`. Payments settle the earliest month first. Until the deposit is in, nothing is settled. Then the paid share of a month activates that share of its sessions, in date order. A half-paid session counts until the rest is overdue.
- **Several children:** a payment fills every open deposit first, then the oldest charge, so one payment starts training for all of them.
- **Register:** present and late are refused (402) for a regular session that is not paid for. Absent and excused can always be recorded. Special, private and rolled-over sessions are not checked. Charges made before this change stay active.
- **Absences** (`ops_absences`) must be reported at least a day before. The place becomes free for that date.
- **Rollover:** counted at the start of the next month. When absences reported in time reach the share, all of them can be booked in the swimmer's own squad during that month (`ops_rollover_bookings`), if last month is fully paid. Below the share none roll over. A swimmer who came after all does not count. Unused ones end with the month. There are no refunds.

`TEST_DAYS=12 bash tests/e2e/run.sh` runs the API tests 12 days ahead.

## Swimmers page (`src/server/insights.ts`, `src/shared/insights.ts`)

Admins only (`admin:insights`), limited to the admin's venue. For each swimmer over a period (their subscription, a month, or chosen dates): sessions signed up for, attended, missed, reported away, not marked, to come and extra; plus payments, training times and gala answers. A session belongs to exactly one group. "Signed up" means scheduled on the swimmer's days inside a subscription; days given up later still count until the change. The attendance percentage uses only sessions that were marked. Filters run in the browser; `GET /api/admin/swimmers/:id/sessions` lists every session. Health information is never included.

## Galas and competitions (`src/server/eventRoutes.ts`)

- A competition is a gala: one type (`gala`), labelled "Gala or competition", added only in Events. The calendar shows it by itself and no longer accepts competitions added by hand; older ones stay visible.
- Staff type the venue of each one.
- The card opens to show the flyer or meet summons, transport and **Important information** (`important_info`), which staff type: price per race, times, fines and so on.
- Galas longer than a day ask which days. Families can leave a note, change both, or answer "not coming" (`events_declines`) until `entries_close`.
- Entries are charged per race, so confirming creates no charge (`fee_later`). When entries are done, staff post the total for each swimmer's races (`POST /api/admin/events/:id/entry-fees`) and the family is told. It can be corrected until they pay.
- **Gala fees are never Orion receivables**, like pool charges: no invoice, no balance. The amount (`events_registrations.fee_kes`) shows in the family's gala card with the gala's `pay_phone`. That number is not in the public catalogue.
- The family pastes the payment message in the card (`POST /api/parent/events/:id/payment`, status `sent`). Staff check the phone and mark it received or not received (`POST /api/admin/events/:id/entry-payment`). A reused M-Pesa code is flagged to staff. A finished gala stays visible to families who still owe.
- Age is counted on the first day of the event.
- `eligible_swimmer_ids`: null means everyone in the age range. A list means only those swimmers can answer. It is never public; each family sees its own (`selectedFor`). Families are told when a swimmer is added or taken off.

## Client accounts (`src/server/access.ts`, `src/server/lifecycle.ts`)

- **Sign-in:** Google, or any email with a password (client site only; staff keep Google and the second factor). Firebase must have the Email/Password provider on. New clients start onboarding at once. `users.email_verified` is false until they open the emailed link, and an unconfirmed sign-in is never given an existing account, a second sign-in or a staff role. Without this, anyone could type a client's email and open their account.
- **Second sign-in:** one more parent or guardian per account (`crm_account_guardians`). Always find a person's account with `accountOf`, never by `owner_user_id` alone.
- **Inactive:** hourly, `deactivateInactive` turns off approved accounts with no app use, plan, attendance, booking, payment or event for `inactiveMonths` (Settings, Billing rules; 3, 0 = never). Status becomes `inactive`, the old one is kept in `status_before_inactive`, and training places are released. `registerActivityGate` blocks every `/api/parent` route except asking for activation and contact details. Staff activate from Today, Client approvals or the client page.

## Automatic notifications (`src/server/notifications.ts`, `src/shared/notifications.ts`)

Every notice is one row in `comms_broadcasts`, whoever writes it. Families read them under the bell (`/parent/notifications`); `notices_seen_at` marks what is new.

- **At once, always:** training moved, paused or back on, pool closed or reopened (`tellClosure`), gala changed or cancelled, and the money and booking notices already sent by each route.
- **Reminders:** `runReminders` runs every 10 minutes. Evening: training, event and assessment tomorrow. Morning: payment due (some days before and on the day), deposit due (the day after subscribing and two days later), race fees due, renewal (`renewalNoticeDays` before the plan ends and on its last day, which is a month end). Nothing goes out from 21:00.
- **Once only:** a key in `comms_reminders_sent` is saved in the same transaction as the notice, so several servers can run the job. If the server was down it catches up later the same day.
- Training reminders skip closed pools, reported absences, unconfirmed places and sessions that are not active. Money reminders wait while a payment is being checked.
- **Phone alerts:** `pushNotices` runs every 20 seconds and sends each new notice (staff messages too) by Web Push to `comms_push_devices`. It needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`). Without them the inbox still works. Endpoints are limited to the phone makers' services. iPhones need the app on the Home Screen.
- The server must stay running. If the host puts it to sleep, call `runReminders` and `pushNotices` from its scheduler.
- Settings, Notifications (`config:notifications`): times, days before, switches and the last reminders sent.

## Contact details (`src/server/contact.ts`)

One phone, WhatsApp, email and hours, in Settings, Contact (`config:contact`). Every client screen reads them live. The policies fill in `{{phone}}` when published.

