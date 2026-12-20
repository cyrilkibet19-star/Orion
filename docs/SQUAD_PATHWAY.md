# ORION AQUATICS — Squad Structure & Development Pathway

**Philosophy:** every swimmer starts somewhere, develops through a structured pathway, and has the opportunity to reach the highest level of competitive swimming.

## 1. The three-squad structure

| # | Squad | Identity | Purpose |
|---|---|---|---|
| 01 | **Foundation Squad** | Rubber Ducks | Water confidence, safety and fundamental swimming skills. The starting point of the Orion journey. |
| 02 | **Development Squad** | Development | Technical mastery, stroke development and preparation for competitive swimming. |
| 03 | **Performance Squad** | Constellation | High-performance training, competitive excellence and long-term athlete development. The highest level of the Orion pathway. |

**Development I and Development II are levels inside the one Development Squad, not separate squads.** Administratively there are three squads; training groups (`training_groups`) such as "Development I — Rigel" or "Development II — Rongai" differentiate swimmers by ability and training load.

## 2. How it maps to the system
- Source of truth for names/wording: `src/shared/pathway.ts`.
- One `academy_programmes` row per squad per branch (Rubber Ducks Foundation Squad, Development Squad, Constellation Performance Squad). Levels live in training-group names.
- Public pathway section on the homepage renders from `pathway.ts`; fees, ages and branches come from the live catalog.
- Existing databases: run `db/migrations/2026-12-squad-pathway.sql` (idempotent) to rename old programmes/groups.

## 3. To be defined by the Head Coach (not invented here)
Entry criteria and assessment standards per squad, promotion criteria between squads and between Development I and II, age bands, training volume and sessions per week per squad, coach ratios, competition expectations, and parent communication at each transition. Existing seed values (ages 4–7 / 8–12 / 11–17, 3–5 sessions a week) are placeholders.
