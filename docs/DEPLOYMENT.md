# Deployment & operations

## Environment variables
| Var | Purpose |
|---|---|
| `SQL_HOST`, `SQL_PORT` (5432), `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | PostgreSQL |
| `SQL_SSL` | `true` to use TLS to the DB |
| `SUPERADMIN_EMAIL` | Only address granted superadmin on first (verified) sign-in |
| `NODE_ENV` | `production` in prod (enables HSTS, disables MFA dev bypass) |
| `SEED_DEMO_DATA` | `true` only in demo environments |
| `MFA_DEV_BYPASS` | Dev only; ignored in production |
| `STAFF_HOSTS` | Comma-separated staff hostnames, e.g. `staff.example.com` |
| `CLIENT_URL` | Public client URL, used by the staff portal link |
| `ALLOW_SINGLE_ADMIN_APPROVAL` | Owner and Superadmin can always approve their own proposals. `true` extends that to every admin (not recommended) |
| `PORT` | HTTP port |

Firebase Admin credentials are read by `src/lib/firebase-admin.ts`; never commit them.

## First deploy
1. Create PostgreSQL DB; ensure the `btree_gist` extension can be created.
2. `npm ci` (or `npm install`), set env.
3. `npx drizzle-kit push` (schema).
4. `psql -f db/hardening.sql` (idempotent). If it reports duplicate M-Pesa refs, reject/resolve them first.
5. `npm run build`, then start `server.ts` (tsx).
6. Reverse proxy: two hostnames to the same app, **preserving the `Host` header**; set `STAFF_HOSTS`.
7. Firebase: add both hostnames to Authorized domains; enable Identity Platform with TOTP MFA for staff.
8. Sign in once as `SUPERADMIN_EMAIL`, enrol TOTP, then configure the payment channel (Payment Settings) and slots.

## Upgrades
Re-run `drizzle-kit push` then `db/hardening.sql`. Take a backup first.

## Checks before release
`npx tsc --noEmit && npx vite build && npm run test:logic && bash tests/e2e/run.sh` (the last needs a local Postgres and a `*_test` database).

## SEO

- Set `CLIENT_URL` to the public site address (for example `https://orionaquatics.co.ke`). Canonical links, the sitemap and social-share images are built from it and **only** from it. Without it the site still works, but there is no canonical, sitemap or absolute share image.
- The server injects the page description, canonical URL, Open Graph/Twitter tags and schema.org structured data (organisation plus one location per active branch) into the page, so crawlers get them without running JavaScript.
- `/robots.txt` and `/sitemap.xml` are served by the app. Portals (`/staff`, `/admin`, `/superadmin`, `/coach`, `/parent`) and `/api` are sent with `X-Robots-Tag: noindex`; the staff hostname is blocked entirely.
- After going live: add the site in Google Search Console, submit `https://<your-site>/sitemap.xml`, and request indexing of the home page. Claim a Google Business Profile for each branch.

## Upgrade: onboarding, notices and mobile (December 2026)

Existing databases: run `psql -f db/migrations/2026-12-onboarding-sync.sql` before starting the new version. It only adds columns and is safe to run twice.

## Upgrade: plans, waivers, events and authority matrix (December 2026)

On an existing database, before starting the new version:

1. Back up the database.
2. `psql -f db/migrations/2026-12-onboarding-sync.sql` (if not already run)
3. `psql -f db/migrations/2026-12-subscriptions-and-authority.sql`
4. `psql -f db/hardening.sql`

Both migrations only add, and are safe to run twice. Run `db/hardening.sql` again after any `drizzle-kit push`: push removes the check constraints it does not know about.

Then, as a superadmin or owner: set the private coaching price and check the other figures under **Settings, Billing rules** and **Camps**; add training slots for every squad; add your own flyers and product pictures.

Uploaded pictures and flyers are kept in the database (`media_files`, 5 MB each at most). If they grow past a few hundred files, move them to object storage behind the same `/api/public/media/:key` address.

### Upgrade: shop, joining t-shirts, payment methods, pool tracking and policies (31 December 2026)

1. Back up the database.
2. `psql -f db/migrations/2026-12-shop-pool-policies.sql`
3. `psql -f db/migrations/2026-12-deposits-and-rollovers.sql`
4. `psql -f db/migrations/2026-12-gala-replies.sql`, then `2026-12-gala-payments.sql` , `2027-01-notifications.sql` and `2027-01-client-accounts.sql`
5. `psql -f db/hardening.sql`

Before opening registers: every swimmer who trains needs a subscription in the app, because the register refuses unpaid sessions. To move over gradually, switch off **Only paid sessions can be attended** in Settings, Billing rules.

Then: tick **Joining t-shirt** on the right products (products named "t-shirt" are ticked by the migration), check which payment methods families see, and review and publish **Club policies**.

The server runs a tidy-up on start and every hour: it frees places given up at renewal and sends renewal requests. It is safe with several servers.

### Automatic notifications (1 January 2027)

Run `db/migrations/2027-01-notifications.sql`. For phone alerts, run `npx web-push generate-vapid-keys` once and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secret) and `CLIENT_URL` on the server. Never change the keys later: every phone would have to turn alerts on again. Keep at least one server running all the time.

### Client sign-in with any email (2 January 2027)

Run `db/migrations/2027-01-client-accounts.sql`. In Firebase, Authentication, Sign-in method: turn on Email/Password and keep "email enumeration protection" on. Keep "one account per email address".
