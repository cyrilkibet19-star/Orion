# ORION AQUATICS — Squad Structure & Development Pathway

**Philosophy:** every swimmer starts somewhere, develops through a structured pathway, and has the opportunity to reach the highest level of competitive swimming.

## 1. The three-squad structure

| # | Squad | Identity | Purpose |
|---|---|---|---|
| 01 | **Foundation Squad** | Rubber Ducks | Water confidence, safety and fundamental swimming skills. The starting point of the Orion journey. |
| 02 | **Development Squad** | Development | Technical mastery, stroke development and preparation for competitive swimming. |
| 03 | **Performance Squad** | Constellation | High-performance training, competitive excellence and long-term athlete development. The highest level of the Orion pathway. |

**Development I and Development II are levels inside the one Development Squad, not separate squads.** Administratively there are three squads; training groups (`training_groups`) such as "Development I — Polaris" or "Development II — Sirius" differentiate swimmers by ability and training load.

## 2. How it maps to the system
- Source of truth for names/wording: `src/shared/pathway.ts`.
- One `academy_programmes` row per squad per branch (Rubber Ducks Foundation Squad, Development Squad, Constellation Performance Squad). Levels live in training-group names.
- Public pathway section on the homepage renders from `pathway.ts`; fees, ages and branches come from the live catalog.
- Existing databases: run `db/migrations/2026-12-squad-pathway.sql` (idempotent) to rename old programmes/groups.

## 3. To be defined by the Head Coach (not invented here)
Entry criteria and assessment standards per squad, promotion criteria between squads and between Development I and II, age bands, training volume and sessions per week per squad, coach ratios, competition expectations, and parent communication at each transition. Existing seed values (ages 4–7 / 8–12 / 11–17, 3–5 sessions a week) are placeholders.

## 4. Training fees (configurable)
The table below is the starting configuration. Owners/general managers change it under **Settings → Fees**; `src/shared/fees.ts` holds only the defaults used to seed a fresh database.

Flat **KES 3,600 per weekly session**, identical for every squad and branch (`src/shared/fees.ts`):

| Sessions / week | Monthly fee (KES) |
|---|---|
| 1 | 3,600 |
| 2 | 7,200 |
| 3 | 10,800 |
| 4 | 14,400 |
| 5 | 18,000 |

- Each programme carries the five tiers as `academy_packages`. Billing runs charge the account's chosen package **per swimmer**. The package is stored per account, so all swimmers on one account are billed at the same tier; use an approved price override for exceptions. (Per-swimmer tiers would need a schema change.)
- Existing databases: run `npx drizzle-kit push` (adds the new tables/columns), then `db/migrations/2026-12-fee-structure.sql` (idempotent). It does not alter issued invoices.
- Pool/venue charges remain separate and are never part of Orion tuition.
