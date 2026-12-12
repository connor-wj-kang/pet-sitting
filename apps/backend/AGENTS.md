# Backend Workspace Agent Contract (`apps/backend`)

This workspace (`@pet-sitting/backend`) is the self-hosted Convex backend inside the `pet-sitting` monorepo. Follow the root `AGENTS.md` for universal guardrails, formatting, git hooks, and cross-workspace workflows alongside the Convex-specific rules below.

## Convex AI Guidelines Precedence

Read `convex/_generated/ai/guidelines.md` for baseline Convex API patterns, but **always defer to this file and `apps/backend/eslint.config.mjs` whenever they conflict** (generated guidelines are generic and diverge from this repo on Hono HTTP routers vs `httpRouter`, trigger-wrapped `mutation`/`internalMutation` from `./lib/functions`, mandatory `returns` validators, `createTestConvex()` from `./test.setup`, no wall-clock reads inside domain `model.ts`, and restricted comments). Refresh generated Convex AI files and external skills from the monorepo root with `npm run skills:update`.

## Architecture & Stack

- **Backend & Database**: Self-hosted Convex backend (`apps/backend/convex/`) serving workspace consumers (`@pet-sitting/web`, `@pet-sitting/admin`, `@pet-sitting/miniprogram`, `@pet-sitting/e2e`). Organized as vertical domain folders (`convex/{adminAuth,audits,community,dailyTips,dispatch,home,leads,legal,marketplace,notifications,orders,overview,payments,uploads,users,verifications,wechat}/{schema,model,public,admin,ops,http,actions,node}.ts`) over a shared cross-cutting foundation (`convex/lib/*`, including modular `convex/lib/triggers/*` and `convex/lib/counter.ts`), with root `convex/schema.ts` composing domain tables and root `convex/http.ts` mounting modular Hono sub-routers (`HttpRouterWithHono` from `convex-helpers/server/hono`).
- **Workspace API Contract**: Export the canonical standalone TypeScript API specification to `api-spec/api.ts` via `npm run api-spec:refresh` (self-contained ephemeral backend; updates both `convex/_generated/` and `api-spec/api.ts` without touching `.env.local`) or `npm run api-spec` against a running dev backend. `package.json` exposes `api-spec/api.ts` (types) and `api-spec/runtime.mjs` (pure-ESM `anyApi` runtime) directly as `@pet-sitting/backend/api-spec`. Commit `convex/_generated/` and `api-spec/api.ts`.
- **Deployments & Local Runtime**:
  - **Local Dev**: Convex CLI anonymous local deployment (`npm run dev:backend` from root or `npm run dev` in `apps/backend`, persistent SQLite state in `.convex/local/default/`, ports `3210`/`3211`, local dashboard via `npx convex dashboard`, auto-managed `.env.local`).
  - **Local & CI Test**: Isolated ephemeral Convex CLI anonymous local backend (`CONVEX_AGENT_MODE=anonymous`, ports `3220`/`3221`, temp workspace) run through `npm run test:backend:integration` (`scripts/test-local-backend.ts`) — leaves `.env.local` and `.convex/local/default/` untouched (there is no `staging` environment).
  - **Production**: Sole remote self-hosted deployment on the VPS under `apps/backend/deploy/` (PostgreSQL 17 + single Convex backend + Caddy), targeted via `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY` — deployed via `.github/workflows/deploy-backend.yml` or locally via `.env.production` (`npm run deploy:backend:prod`).
- **Testing**:
  - **Unit (Vitest, 3 projects)**:
    - `convex` (`edge-runtime`, `convex/**/*.test.ts`, excluding `*.node.test.ts`): always instantiate via `createTestConvex()` from `convex/test.setup.ts` so mounted components (`@convex-dev/aggregate`, `@convex-dev/auth`, `@convex-dev/rate-limiter`, `@convex-dev/sharded-counter`, `@convex-dev/workpool`) are registered.
    - `convex-node` (`node`, `convex/**/*.node.test.ts`): `"use node"` crypto and external integration tests.
    - `scripts` (`node`, `scripts/**/*.test.ts`): harness, workspace, and MCP server unit tests.
  - **Integration & Smoke**: `npm run test:integration` starts an ephemeral local Convex backend (`IS_TEST=true`) and runs `tests/backend/` (`vitest.backend.config.mts`, using `ConvexTestingHelper` + `convex/testingFunctions.ts` `clearAll` with loopback-only URL guard) + read-only `tests/smoke/` (`vitest.smoke.config.mts`).
  - **Full-stack E2E**: `e2e/` wraps `scripts/test-local-backend.ts --exec` to test real flows across `@pet-sitting/backend`, `@pet-sitting/web`, and `@pet-sitting/admin`.

## Commands

Run from monorepo root (or inside `apps/backend` without `--workspace`):

- `npm run dev:backend` — start local anonymous Convex backend (`:3210`/`:3211`) and watch `convex/`
- `npm run check:backend` — fast backend-only verification loop (`lint`, `arch:check`, `typecheck`, `test`)
- `npm run api-spec:refresh` — regenerate `convex/_generated/` and `api-spec/api.ts` via an isolated ephemeral backend
- `npm run test:backend:integration -- --check-api-spec` — run ephemeral local backend integration + smoke tests and verify `api-spec/api.ts` freshness (supports `-- --keep`, `-- --no-smoke`, `-- --exec "<cmd>"`)
- `npm run test:backend:smoke` — run strictly read-only smoke tests against local dev/test or deployed `production`
- `npm run deploy:backend:prod` — typecheck and deploy Convex functions to self-hosted production via `.env.production` (`--typecheck disable` avoids Convex CLI's unhoisted `typescript` lookup)
- `npm run mcp:backend:prod` — start the hardened read-only self-hosted Convex production MCP server (`scripts/mcp-server.ts`, registered as `convex-prod` in `.mcp.json`); `runOneoffQuery` and sensitive PII/auth/token tables are disabled by default unless opted in via `--allow-oneoff-query` / `--allow-sensitive-tables`
- Workspace-local helpers (`apps/backend`): `npm run codegen`, `npm run api-spec`, `npm run test:watch`, `npm run test:debug`, `npm run test:coverage`

## Backend-Specific Rules & Conventions

- **Workspace Convex API contract**: Always define both `args` and `returns` validators (`convex/values`) on every registered Convex `query`, `mutation`, and `action` (enforced by ESLint) so `api-spec/api.ts` generates complete end-to-end TypeScript types without `any`. Re-run `npm run api-spec:refresh` after schema, component, or public API changes.
- **Vertical domain layering** (enforced by `dependency-cruiser` and ESLint):
  - Organize each domain under `convex/<domain>/` (`schema.ts`, `model.ts` or `model/*`, `public.ts`, `admin.ts`, `ops.ts`, optional `http.ts`, optional V8 `actions.ts`, optional `"use node"` `node.ts` + `node/*`, colocated `*.test.ts`) over `convex/lib/*`. Keep single-domain validators inside `<domain>/schema.ts` and only truly multi-domain validators in `convex/lib/validators.ts`.
  - Keep RPC/HTTP entrypoints thin and put validation, query streams, stats, and DB helpers in `<domain>/model.ts` (or `<domain>/model/*`).
  - `<domain>/model.ts` cannot register Convex functions or import upward from endpoints or `_generated/api`; `<domain>/http.ts` must delegate via `internal.<domain>.*` (never importing `model.ts`); endpoints must not import HTTP routers; V8 modules must not import `<domain>/node/*` helpers; `convex/lib/*` and `<domain>/schema.ts` cannot import domain models or endpoints; root `convex/schema.ts` only composes `<domain>/schema.ts`.
- **Triggers & wrappers**: Always import `mutation`, `internalMutation`, `adminQuery`, `adminMutation`, `superAdminQuery`, and `superAdminMutation` from `./lib/functions` (or `../lib/functions`) so `Triggers` (`convex/lib/triggers/*`, e.g. `@convex-dev/aggregate`) stay in sync on all writes. Never namespace-import `./_generated/server`; reserve `testingTriggerMutation` exclusively for `convex/testingFunctions.ts`.
- **Admin access control**: Register handlers in `convex/*/admin.ts` with `adminQuery` / `adminMutation` / `superAdminQuery` / `superAdminMutation` from `../lib/functions` (injecting `ctx.admin`, composing `triggers.wrapDB`, and guarded by ESLint for `args`/`returns` validators and query determinism). Raw `query` / `mutation` / `action` handlers in `convex/*/admin.ts` (such as `adminAuth/admin.ts:me` using `getOptionalAdmin`) remain guarded by `@convex-dev/require-access-control`.
- **Runtime boundaries**: Prefer V8-first actions (`actions.ts`) and Web Crypto / `fetch` helpers (`lib/wechatAuth.ts`, `lib/tencentFaceId.ts`, `lib/zhipu.ts`, `wechat/client.ts`) over `"use node"` to eliminate Node cold starts. Standard Convex V8 files must not use Node-only globals (`Buffer`, `global`, `fs`, etc.; `process.env` is allowed); reserve `"use node"` (`node.ts` and `node/*.node.ts`) strictly for Node-only crypto/XML/SDK dependencies.
- **Modular HTTP APIs (Hono)**: Mount domain sub-routers created with `createDomainRouter()` from `./lib/http` in `convex/http.ts` (`app.route("/v1", <domain>Http)` or `app.route("/v1/<domain>", <domain>Http)` such as `/v1/uploads`). Delegate HTTP handlers via `c.env.runQuery` / `c.env.runMutation` (into `internal.<domain>.ops.*`) or `c.env.runAction` (into V8 `internal.<domain>.actions.*` or `"use node"` `internal.<domain>.node.*`), and let `createApiRouter()` map structured `ConvexError` payloads (`createAppError`) to HTTP status codes centrally. Add explicit `hono/cors` middleware if exposing browser-facing HTTP endpoints.
- **Query streams & cursor pagination**: Use `stream` / `mergedStream` from `convex-helpers/server/stream` over hand-rolled async iterators; paginate list queries with `paginationOptsValidator` + `.paginate(args.paginationOpts)` + `paginationResultValidator(...)`, omitting optional filter args (`undefined`) instead of `"ALL"` sentinels.
- **Aggregates, sharded counters, geohash, & mutation discipline**: Use `@convex-dev/aggregate` + modular `convex/lib/triggers/*` (avoiding monotonic `_creationTime` sort keys), `@convex-dev/sharded-counter` (`convex/lib/counter.ts`) for high-contention write counters (never call `.count()` inside hot write mutations), and geohash prefix indexes (`convex/lib/geo.ts`) for spatial search; do not re-read right after `ctx.db.patch` and short-circuit no-op writes; do not blindly swap Chinese/phone-tail substring search for `.searchIndex()` (Tantivy `SimpleTokenizer` splits on whitespace/punctuation).
- **Deterministic clock discipline**: Never declare `now: v.optional(v.number())` or call `Date.now()` / zero-arg `new Date()` inside domain `model.ts` (enforced by ESLint). Require `now: v.number()` explicitly or rely on the ambient clock in entrypoints.
- **New component wiring checklist**: Wire all four places together: (1) `convex/convex.config.ts`, (2) `convex/test.setup.ts` (`createTestConvex`), (3) `vitest.config.mts` (`server.deps.inline`), and (4) `convex/testingFunctions.ts` (`clearAll`).
- **Self-contained tsconfig parity**: `apps/backend/tsconfig.json` and `apps/backend/convex/tsconfig.json` intentionally stay self-contained (not extending root `tsconfig.base.json`) so ephemeral test copies in `/tmp` resolve cleanly; `scripts/lib/workspace.test.ts` asserts strict compiler-option parity with `tsconfig.base.json`.

## Definition of Done

1. Run `npm run check` at the monorepo root (zero errors, zero warnings).
2. Run `npm run api-spec:refresh` if generated files or public Convex functions changed, then `npm run test:backend:integration -- --check-api-spec`.
3. When public API contracts, validation/error shapes, or cross-app behavior changed, run `npm run test:e2e:fullstack:prod` from the monorepo root.
4. Before opening a PR for new Convex modules, run a review pass against the `convex-reviewer` and `convex-suggest` skills.
