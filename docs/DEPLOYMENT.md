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
| `ALLOW_SINGLE_ADMIN_APPROVAL` | `true` lets one admin approve their own payment-channel change (not recommended) |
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
