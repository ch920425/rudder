# Rudder

Orchestration and control platform for agent work (fork/derivative of Paperclip).

## Repo Map & Doc Boundaries

- `server/`: Express REST API, orchestration services, and `server/resources/bundled-skills/`.
- `ui/`: React + Vite board UI.
- `packages/db/`: Drizzle schema, migrations, DB clients.
- `packages/shared/`: shared types, constants, validators, API paths.
- `docs/`: **public website docs** (installation/onboarding).
- `doc/`: **internal contributor & product docs** (`doc/README.md` is the navigation hub; `doc/archive/` is historical only — never treat as current contract).
- **Plan docs:** Write new plans in `doc/plans/YYYY-MM-DD-slug.md` (English, YAML frontmatter per `doc/engineering/DEVELOPING.md` and `doc/plans/_taxonomy.md`).
- **Legacy compatibility:** Preserve `paperclip*` identifiers, config keys, and protocol values unless a deliberate breaking migration is planned.

## Guarded Product Logic Registry (`doc/product/**`)

- `doc/product/` (`GOAL.md`, `PRODUCT.md`, `README.md`, `domains/**`) is the current product-behavior contract. Read it freely, but **never semantically edit `doc/product/**`** unless the user explicitly approves a `doc/product/**` or Product Logic Contract delta (general implementation/fix/ship approval does NOT grant permission).
- Run `pnpm product-logic:check` when changing product logic. If a behavior change needs a registry update without authorization, propose the delta instead of editing silently. After shipping behavior changes, explicitly ask the user whether to sync the delta into `doc/product/**`.

## Dev & DB Commands

Embedded Postgres runs automatically when `DATABASE_URL` is unset (`http://localhost:3100` serves both API and UI):

```bash
pnpm install && pnpm dev                  # API + UI on :3100 (curl /api/health, /api/orgs)
rm -rf ~/.rudder/instances/dev && pnpm dev # reset local dev DB
pnpm db:generate                          # compiles packages/db first (drizzle.config.ts reads dist/schema/*.js)
```

Schema changes: edit `packages/db/src/schema/*.ts`, export from `packages/db/src/schema/index.ts`, run `pnpm db:generate`, then sync `packages/shared`, `server`, and `ui`.

## Core Invariants

- **Org scoping & auth:** Every domain entity is organization-scoped; enforce org boundaries and actor permissions (board vs hashed `agent_api_keys`) on every `/api` endpoint, and log activity for mutations.
- **Control-plane invariants:** Preserve single-assignee tasks, atomic issue checkout, governed approval gates, budget hard-stop auto-pause, and mutation activity logging.
- **Skills:** Keep `server/resources/bundled-skills/<slug>/` and sibling `references/` in sync. Name repo-local dev skills `*-maintainer` under `.agents/skills/maintainer/` with matching frontmatter `name`.
- **UI (`doc/engineering/DESIGN.md`):** Keep `Desktop Shell` contract intact (no raw-wallpaper transparency or glass treatment in work cards). Store temporary visual-verification screenshots in `/tmp`, never repo root.

## Verification

```bash
pnpm lint               # pnpm lint:fix for import sorting
pnpm -r typecheck
pnpm test:run           # Vitest + test:node (bundled skills & local plugins)
pnpm build
pnpm product-logic:check
```

- **Desktop startup/packaging/migrations/profiles:** Must run `pnpm desktop:verify` (packaged smoke, not dev shell alone).
- **Feature/workflow changes:** Add or update real automated E2E coverage (`pnpm test:e2e` / `pnpm test:release-smoke`) covering edge/failure cases.
- **Visible UI changes:** Visually inspect rendered browser/desktop output before hand-off.
