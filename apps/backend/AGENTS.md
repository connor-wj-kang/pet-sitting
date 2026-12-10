# Backend Workspace Agent Contract (`apps/backend`)

This workspace (`@pet-sitting/backend`) is the self-hosted Convex backend inside the `pet-sitting` npm-workspaces monorepo. Follow the monorepo root `AGENTS.md` alongside the Convex-specific rules below.

## Architecture & Stack

- **Backend & Database**: Self-hosted Convex backend (`apps/backend/convex/`) serving workspace consumers (`@pet-sitting/web`, `@pet-sitting/admin`, `@pet-sitting/e2e`) and future external HTTP/WeChat Mini Program clients. Organized as vertical domain folders (`convex/<domain>/{schema,model,public,admin,ops,http,node}.ts`) over a shared cross-cutting foundation (`convex/lib/{errors,triggers,functions,http}.ts`), with root `convex/schema.ts` composing domain tables and root `convex/http.ts` mounting modular Hono sub-routers (`HttpRouterWithHono` from `convex-helpers/server/hono`).
- **Workspace API Contract**: Export the canonical standalone TypeScript API specification to `api-spec/api.ts` via `npm run api-spec:refresh` (self-contained ephemeral backend; updates both `convex/_generated/` and `api-spec/api.ts` without touching `.env.local`) or `npm run api-spec` against a running dev backend. `package.json` exposes `api-spec/api.ts` (types) and `api-spec/runtime.mjs` (pure-ESM `anyApi` runtime) directly as `@pet-sitting/backend/api-spec` — zero copying or cross-repo syncing. Commit `convex/_generated/` and `api-spec/api.ts` to version control.
- **Deployments & Local Runtime**:
  - **Local Dev**: Convex CLI anonymous local deployment (`npm run dev:backend` from root or `npm run dev` in `apps/backend`, persistent SQLite state in `.convex/local/default/`, default ports `3210`/`3211`, local dashboard via `npx convex dashboard`, auto-managed `.env.local`; no Docker or Convex account required).
  - **Local & CI Test**: isolated ephemeral Convex CLI anonymous local backend (`CONVEX_AGENT_MODE=anonymous`, ports `3220`/`3221`, temp workspace) run through `npm run test:backend:integration` (from root) / `npm run test:integration` (in `apps/backend`, `scripts/test-local-backend.ts`) and `.github/workflows/ci.yml` — leaves `.env.local` and `.convex/local/default/` untouched and replaces a remote `test` server (there is no `staging` environment).
  - **Production**: sole remote self-hosted deployment on the 2 vCPU / 2 GiB RAM VPS under `apps/backend/deploy/` (PostgreSQL 17 + single Convex backend + Caddy), targeted via `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY` — deployed automatically on `push` to `main` (or manually via `workflow_dispatch`) through `.github/workflows/deploy-backend.yml` using GitHub Environment `production` Secrets, or locally via `.env.production` (`npm run deploy:backend:prod` from root or `npm run deploy:prod` in `apps/backend`).
- **Testing**: Vitest with `convex-test` in `edge-runtime` (`convex/**/*.test.ts`, always instantiated via `createTestConvex()` from `convex/test.setup.ts` so mounted components like `@convex-dev/aggregate` are registered), `npm run test:integration` (`scripts/test-local-backend.ts` with `CONVEX_AGENT_MODE=anonymous` and `IS_TEST=true`) running `vitest.backend.config.mts` (`tests/backend/`, using `ConvexTestingHelper` + `convex/testingFunctions.ts` `clearAll` gated by `IS_TEST=true` and enforcing a loopback-only URL guard) + `vitest.smoke.config.mts` against an isolated ephemeral local Convex backend (ports `3220`/`3221`), `vitest.smoke.config.mts` (`tests/smoke/`) for strictly read-only post-deploy smoke tests safe to run against local dev/test and `production`, and the consolidated Playwright E2E workspace (`e2e/`) which wraps `scripts/test-local-backend.ts --exec` to verify real full-stack flows across `@pet-sitting/backend`, `@pet-sitting/web`, and `@pet-sitting/admin`.

## Commands (run inside `apps/backend` or via `npm --workspace=@pet-sitting/backend run ...`)

- `npm run dev` — start the Convex CLI anonymous local dev backend (`.convex/local/default/`, ports `3210`/`3211`), watch `convex/` functions, and serve the local dashboard
- `npm run codegen` — regenerate `convex/_generated/` and typecheck Convex functions (requires a configured deployment)
- `npm run api-spec` — generate `api-spec/api.ts` (`convex-helpers ts-api-spec`) against a running local backend
- `npm run api-spec:refresh` — regenerate `convex/_generated/` and `api-spec/api.ts` via an isolated ephemeral anonymous local backend (`scripts/refresh-api-spec.ts`, leaves `.env.local` and `.convex/local/default/` untouched)
- `npm run deploy` / `npm run deploy:prod` — run workspace TypeScript checks (with pre-deploy `codegen` for `deploy`) and deploy Convex functions to self-hosted production with `--typecheck disable` (avoiding Convex CLI's unhoisted `node_modules/typescript` lookup; using current env vars or `.env.production`)
- `npm run lint` / `npm run lint:fix` — run ESLint (`--max-warnings 0`, `noInlineConfig`, type-aware TS, strict `@convex-dev/eslint-plugin`, and anti-workaround guardrails)
- `npm run arch:check` — run `dependency-cruiser` circular dependency and Convex layering checks (`../../dependency-cruiser.config.mjs`)
- `npm run typecheck` — typecheck `apps/backend/tsconfig.json` and `apps/backend/convex/tsconfig.json` (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`)
- `npm run test` / `npm run test:coverage` / `npm run test:watch` / `npm run test:debug` — run Vitest `convex-test` unit tests (and V8 coverage with thresholds)
- `npm run test:integration` — start a fresh ephemeral Convex CLI anonymous local backend in an isolated temp workspace (ports `3220`/`3221`), push functions with typecheck, set `IS_TEST=true`, run `tests/backend/` integration tests (`vitest.backend.config.mts`) + `test:smoke`, and clean up automatically (supports `-- --keep`, `-- --no-smoke`, `-- --check-api-spec`, and `-- --exec "<cmd>"` to run an external command in the caller's cwd with `CONVEX_SELF_HOSTED_URL`, `CONVEX_SELF_HOSTED_ADMIN_KEY`, and `CONVEX_SELF_HOSTED_SITE_URL` exported)
- `npm run test:smoke` — run strictly read-only post-deploy smoke tests (`tests/smoke/`) against local dev/test or deployed `production`
- `npm run mcp:prod` — run the read-only self-hosted Convex MCP server (`scripts/mcp-server.ts`, also registered as `convex-prod` in root `.mcp.json`) against `https://api.homepet.cn` and `https://site.homepet.cn` using `apps/backend/.env.production` (no Convex Cloud account required)
- `npm run skills:update` — update Convex AI files (`npx --yes convex ai-files update`)
- Root monorepo verification gates: `npm run check` (`lint` + `lint:workflows` + `format:check` + `knip` + `arch:check` + `typecheck` + `test:coverage` + `build`), `npm run test:backend:integration -- --check-api-spec`, and `npm run test:e2e:fullstack:prod`

## Project Rules & Conventions

- **Workspace Convex API contract**: Always define both `args` and `returns` validators (`convex/values`) on every registered Convex `query`, `mutation`, and `action` (enforced by ESLint) so `api-spec/api.ts` generates complete end-to-end TypeScript types without `any`. Re-run `npm run api-spec:refresh` after schema/component/public API changes; all workspace consumers (`apps/web`, `apps/admin`, `e2e`) pick up the updated types immediately through `@pet-sitting/backend/api-spec`.
- **Convex idioms & installed primitives playbook**:
  - **Vertical domain layering**: Organize each bounded domain under `convex/<domain>/` (`schema.ts`, `model.ts` or `model/*`, `public.ts`, `admin.ts`, `ops.ts`, optional `http.ts` for external/WeChat REST sub-routers, optional `node.ts` for `"use node"` actions, colocated `*.test.ts`), built on top of `convex/lib/*` (`errors.ts`, `triggers.ts`, `functions.ts`, `http.ts`). Keep RPC/HTTP entrypoints thin and put validation, query streams, stats, and DB helpers in `<domain>/model.ts`. Enforced by `dependency-cruiser` (`npm run arch:check`) and ESLint: zero circular dependencies, `<domain>/model.ts` cannot register Convex functions or import upward from endpoints or `_generated/api`, `<domain>/http.ts` must delegate via `internal.<domain>.ops.*` (never importing `model.ts`), endpoints must not import HTTP routers, `convex/lib/*` and `<domain>/schema.ts` cannot import domain models or endpoints, and root `convex/schema.ts` only composes `<domain>/schema.ts`.
  - **Triggers & wrappers**: Always import `mutation` and `internalMutation` from `./lib/functions` (or `../lib/functions`) — enforced by ESLint outside `convex/lib/functions.ts` and `convex/testingFunctions.ts` — so `Triggers` (e.g. `@convex-dev/aggregate`) stay in sync on both public and internal database writes.
  - **Modular HTTP APIs (Hono)**: Mount domain HTTP sub-routers created with `createDomainRouter()` from `./lib/http` inside `convex/http.ts` (`app.route("/v1/<domain>", <domain>Http)`). Keep each HTTP handler to a single `c.env.runQuery` or `c.env.runMutation` call into `internal.<domain>.ops.*`, and let `createApiRouter()` map structured `ConvexError` payloads (`createAppError` from `convex/lib/errors.ts`) to HTTP status codes centrally.
  - **Query streams over hand-rolled iterators**: When merging multiple index ranges or filtering streams (e.g. querying by a prefix field ordered by `_creationTime` across low-cardinality values), use `stream` and `mergedStream` from `convex-helpers/server/stream` instead of hand-rolling `Symbol.asyncIterator` merges.
  - **Native cursor pagination & optional filters**: Paginate list queries with `paginationOptsValidator` + `.paginate(args.paginationOpts)` + `paginationResultValidator(...)`, and represent "all" filters by omitting optional args (`undefined`) instead of `"ALL"` sentinel strings or cursorless `limit + hasMore`.
  - **Aggregates & components**: Use `@convex-dev/aggregate` + `Triggers` (plus an idempotent batched `internalMutation` backfill when attaching to populated tables) instead of single-row counter tables or `.collect().length`; prefer official Convex components (e.g. `@convex-dev/rate-limiter`, `@convex-dev/workflow`, `@convex-dev/workpool`) over hand-rolled equivalents.
  - **Mutation discipline**: Mutations run in a single serializable ACID transaction — do not re-read a document with `ctx.db.get` right after `ctx.db.patch`, and short-circuit no-op updates to avoid unnecessary writes and reactive invalidations.
  - **CJK & substring search**: Do not blindly replace Chinese or phone-tail substring searches with Convex's built-in `.searchIndex()` (Tantivy `SimpleTokenizer` splits on whitespace/punctuation and does not match arbitrary CJK or mid-string substrings).
  - **New component wiring checklist**: Whenever mounting a new Convex component, wire all four places together: (1) `convex/convex.config.ts`, (2) `convex/test.setup.ts` (`createTestConvex`), (3) `vitest.config.mts` (`server.deps.inline`), and (4) `convex/testingFunctions.ts` (`clearAll`).
- **CORS for HTTP actions**: Standard Convex RPC queries/mutations/actions work cross-origin automatically; if adding browser-facing HTTP endpoints in `convex/http.ts` or `convex/<domain>/http.ts`, configure explicit CORS middleware (`hono/cors` with explicit origins).
- **No harness workarounds or inline suppressions**: Never bypass lint, typecheck, formatting, dead-code, coverage, or test gates. Inline suppression directives (`eslint-disable*`, `/* eslint ... */`, `/* global ... */`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `prettier-ignore`, `v8`/`c8`/`istanbul ignore`, `knip-ignore`, etc.) are disabled at the ESLint engine level (`noInlineConfig: true`) and rejected by `no-comments/disallowComments` and `@typescript-eslint/ban-ts-comment` even if an upstream lint message suggests adding one. Never cheat strict types with `any`, double assertions (`as unknown as ...`), or non-null assertions (`!`), never skip or focus tests (`test.skip`, `test.only`, `describe.skip`, etc.), and never weaken harness configs (`eslint.config.mjs`, `tsconfig.json`, hooks, CI) to make checks pass — always fix the underlying root cause.
- **ESLint-enforced code style & guardrails**:
  - Use `const`, arrow functions (`func-style: "expression"`), `type` over `interface`, and `import type` for type-only imports.
  - Type-aware async safety (`no-floating-promises`, `no-misused-promises`, `await-thenable`, `switch-exhaustiveness-check`, `no-unnecessary-type-assertion`), strict `@convex-dev/eslint-plugin` rules (`no-duplicate-indexes`, `no-collect-in-query`, `no-filter-in-query`, `import-wrong-runtime`, `no-time-or-random-in-queries`, `no-top-of-hour-crons`), explicit `returns` validators, trigger-wrapped `mutation` and `internalMutation` imports from `./lib/functions` (or `../lib/functions`), no function registrations inside domain `model.ts`/`schema.ts`/`http.ts`, and `createTestConvex()` in unit tests are enforced as errors.
  - Follow Prettier formatting and Perfectionist natural sorting.
  - Avoid comments; only `/// <reference`, `@ts-check`, and `TODO` comments are allowed.
- **Commits**: Follow Conventional Commits strictly (`commitlint --strict`), e.g. `feat:`, `fix:`, `chore:`, `docs:`, `test:`.

## Definition of Done

- Before reporting completion, run `npm run check` at the monorepo root (`lint` + `lint:workflows` + `format:check` + `knip` + `arch:check` + `typecheck` + `test:coverage` + `build`).
- When backend functions, schema, or components changed, also run `npm run api-spec:refresh` (if generated files or public API changed) and `npm run test:backend:integration -- --check-api-spec`.
- When public API contracts, validation/error shapes, or cross-app behavior changed, run `npm run test:e2e:fullstack:prod` (or `npm run test:e2e:fullstack` during iteration) from the monorepo root to verify real full-stack behavior across `@pet-sitting/backend`, `@pet-sitting/web`, and `@pet-sitting/admin`.
- Before opening a PR for new Convex modules, run an architectural review pass against the installed `convex-reviewer` and `convex-suggest` skills.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
