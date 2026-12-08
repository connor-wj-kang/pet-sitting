# E2E Workspace Agent Contract

## Architecture & Suites

- **Purpose**: Single consolidated Playwright E2E workspace (`@pet-sitting/e2e`) covering fast mocked app suites and real full-stack cross-app journeys across `@pet-sitting/backend`, `@pet-sitting/web`, and `@pet-sitting/admin`.
- **Direct API Contract**: Import `{ api }` (and derive payload/return types) directly from `@pet-sitting/backend/api-spec`. Never copy `api-spec/api.ts` into `e2e/` and never import `convex/_generated/*` or internal `apps/*` files.
- **Three Isolated Suites**:
  - `tests/web/` (`playwright.web.config.ts`, port `3101`): Mocked/backendless marketing site UI, WCAG 2.1 AA accessibility, desktop + mobile (`Pixel 7`) overflow, Next.js 16 `instant()` PPR static shell, and mocked `leads:create` wire-payload assertions (`fullyParallel: true`).
  - `tests/admin/` (`playwright.admin.config.ts`, port `3102`, `NEXT_PUBLIC_CONVEX_MOCK=true`): Mocked/backendless admin UI, WCAG 2.1 AA accessibility, desktop + mobile (`Pixel 7`) overflow, dark/light/system themes, overlay dialogs/sheets, `mockConvexQuery()` overrides, and Next.js 16 `instant()` static shell (`fullyParallel: true`).
  - `tests/fullstack/` (`playwright.fullstack.config.ts`, web `:3001` + admin `:3002` with `NEXT_PUBLIC_CONVEX_MOCK=false`, ephemeral local Convex `:3220`): Real end-to-end WebSocket reactivity, `ConvexError` validation, 24h rate limiting, `@convex-dev/aggregate` metrics, CJK/phone search, and >50-lead cursor pagination (`workers: 1`, `testingFunctions.clearAll` before/after every test, loopback-only URL guard).

## Commands

Run from monorepo root (or inside `e2e/`):

- `npm run test:e2e:web` / `npm run test:e2e:web:prod` — mocked web E2E (`next dev` / `next start`)
- `npm run test:e2e:admin` / `npm run test:e2e:admin:prod` — mocked admin E2E (`next dev` / `next start`)
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — real full-stack E2E (`next dev` / `next start` + ephemeral Convex)
- `npm run test:e2e` / `npm run test:e2e:prod` — run all three suites sequentially (`web` -> `admin` -> `fullstack`)
- `npm run lint --workspace=@pet-sitting/e2e` — strict ESLint (`--max-warnings 0`)
- `npm run typecheck --workspace=@pet-sitting/e2e` — strict TypeScript (`tsc --noEmit`)
- `npm run test --workspace=@pet-sitting/e2e` — Vitest unit tests for E2E harness helpers (`__tests__/`)

## Rules

- Always import `{ expect, test }` (and `instant` in `web`/`admin` suites) from `./fixtures` in every `tests/**/*.spec.ts` file (enforced by ESLint).
- Never skip or focus tests (`test.skip`, `test.only`, `test.fixme`, etc.) and never add inline lint/TS suppressions.
- Never point full-stack tests at non-loopback Convex URLs (`lib/url-guard.ts` enforces loopback-only hosts).
