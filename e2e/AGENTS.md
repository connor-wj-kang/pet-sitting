# E2E Workspace Agent Contract (`@pet-sitting/e2e`)

This workspace (`e2e/`) is the consolidated Playwright E2E suite in the `pet-sitting` monorepo. Follow the root `AGENTS.md` for universal guardrails, formatting, git hooks, and cross-workspace workflows alongside the E2E-specific rules below.

## Architecture & Suites

- **Direct API Contract**: Import `{ api }` (and derive payload/return types) directly from `@pet-sitting/backend/api-spec`. Never copy `api-spec/api.ts` into `e2e/` and never import `convex/_generated/*` or internal `apps/*` files.
- **Three Isolated Suites**:
  - `tests/web/` (`playwright.web.config.ts`, port `3101`): Backendless marketing site UI only — rendering, WCAG 2.1 AA accessibility, desktop + mobile (`Pixel 7`) overflow, interactive FAQ checks, and Next.js 16 `instant()` PPR static shell (`fullyParallel: true`).
  - `tests/admin/` (`playwright.admin.config.ts`, port `3102`, `NEXT_PUBLIC_CONVEX_MOCK=true`): Backendless admin UI only — rendering (with zero-network static fixtures and UI-state `mockConvexQuery()` overrides such as empty states), WCAG 2.1 AA accessibility, desktop + mobile (`Pixel 7`) overflow, dark/light/system themes, overlay dialog/sheet visibility, and Next.js 16 `instant()` static shell (`fullyParallel: true`).
  - `tests/fullstack/` (`playwright.fullstack.config.ts`, web `:3001` + admin `:3003` with `NEXT_PUBLIC_CONVEX_MOCK=false`, ephemeral local Convex `:3220`): All business-logic, CRUD, admin authentication/operations (`admin-auth-and-operations.spec.ts`), and API E2E journeys against the real backend — lead submission, create/update/delete persistence, WebSocket reactivity, `ConvexError` validation, 24h rate limiting, `@convex-dev/aggregate` metrics, CJK/phone search, status/role filtering, and >50-lead cursor pagination (`workers: 1`, `testingFunctions.clearAll` before/after every test, loopback-only URL guard, `retain-on-failure` video cleanup across primary and helper pages).

## Commands

Run from monorepo root (or inside `e2e/` without `--workspace`):

- `npm run check:e2e` — fast E2E-workspace static + unit verification loop (`lint`, `arch:check`, `typecheck`, `test`)
- `npm run test:e2e:web` / `npm run test:e2e:web:prod` / `npm run test:e2e:web:ci` — backendless web UI E2E (`next dev` / `next start` / `--prod --skip-build`)
- `npm run test:e2e:admin` / `npm run test:e2e:admin:prod` / `npm run test:e2e:admin:ci` — backendless admin UI E2E (`next dev` / `next start` / `--prod --skip-build`)
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — real full-stack E2E (`next dev` / `next start` + ephemeral Convex)
- `npm run test:e2e` / `npm run test:e2e:prod` — run all three suites sequentially (`web` -> `admin` -> `fullstack`)

## E2E-Specific Rules

- **Fixtures import**: Always import `{ expect, test }` (and `instant` / `assertAccessible` where provided) from `./fixtures` in every `tests/**/*.spec.ts` file (enforced by ESLint).
- **Playwright hygiene**: `eslint-plugin-playwright` recommended rules are enforced as errors (`no-wait-for-timeout`, `no-force-option`, `no-page-pause`, `prefer-web-first-assertions`, etc.).
- **Strict backendless vs. full-stack boundary**: Keep `tests/web/` and `tests/admin/` strictly backendless UI E2E suites. Put all business-logic, auth, CRUD, API/mutation, validation, rate-limiting, filtering, search, pagination, and persistence E2E tests exclusively in `tests/fullstack/`.
- **Loopback safety**: Never point full-stack tests at non-loopback Convex URLs (`lib/url-guard.ts` enforces loopback-only hosts).

## Definition of Done

1. Run `npm run check:e2e` during iteration, and run root `npm run check` (zero errors, zero warnings) before reporting completion.
2. Run the affected production-parity E2E suite(s) (`npm run test:e2e:web:prod`, `npm run test:e2e:admin:prod`, `npm run test:e2e:fullstack:prod`, or `npm run test:e2e:prod`) and confirm zero failures, zero console/page/HTTP errors, and zero leftover video artifacts.
