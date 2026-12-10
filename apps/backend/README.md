# Pet Sitting Backend (`@pet-sitting/backend`)

Self-hosted [Convex](https://docs.convex.dev/self-hosting) backend workspace (`apps/backend`) serving `@pet-sitting/web`, `@pet-sitting/admin`, and `@pet-sitting/e2e` directly via `@pet-sitting/backend/api-spec`.

## Local Development (Convex CLI Local Deployment)

Local development runs the open-source Convex backend natively via Convex CLI's [anonymous local deployments](https://docs.convex.dev/cli/local-deployments) and [agent mode](https://docs.convex.dev/cli/agent-mode) — no Docker or Convex account required:

1. Start the local Convex dev backend, push functions, and watch for changes (default ports `3210` / `3211`, persistent SQLite state in `.convex/local/default/`, auto-writes `.env.local`):
   ```bash
   # From monorepo root:
   npm run dev:backend
   # Or inside apps/backend:
   npm run dev
   ```
   > If you are already logged into a Convex Cloud account on the same machine, run `CONVEX_AGENT_MODE=anonymous npm run dev:backend` to keep local development anonymous and unlinked.
2. Open the local Convex dashboard while the local dev backend is running (from `apps/backend`):
   ```bash
   npx convex dashboard
   ```

## Local Test Environment (Isolated Ephemeral CLI Local Backend)

Instead of hosting remote `test` and `staging` Convex instances on a 2 GiB RAM VPS — or requiring local Docker — the `test` environment runs locally (and in GitHub Actions CI) as an isolated, ephemeral Convex CLI anonymous local backend (`scripts/test-local-backend.ts`, ports `3220` / `3221`) in a temporary workspace so your dev `.env.local` and `.convex/local/default/` state stay untouched:

```bash
# Spin up a clean ephemeral local Convex backend, push functions with typecheck,
# set IS_TEST=true, run backend integration + read-only smoke tests, and clean up:
npm run test:backend:integration

# Also verify api-spec/api.ts matches the deployed functions (same check as CI):
npm run test:backend:integration -- --check-api-spec

# Keep the local test backend (and its local dashboard) running afterward
# (e.g. for debugging; press Ctrl+C to stop and wipe data):
npm run test:backend:integration -- --keep

# Wrap an external command (such as full-stack Playwright E2E in e2e/)
# against a fresh IS_TEST=true ephemeral backend and clean up automatically:
npm run test:backend:integration -- --check-api-spec --exec 'echo "$CONVEX_SELF_HOSTED_URL"'
```

## Workspace API Contract (`@pet-sitting/backend/api-spec`)

After updating Convex schema, components, or public functions (always include both `args` and `returns` validators), regenerate `convex/_generated/` and `api-spec/api.ts` without touching `.env.local`:

```bash
npm run api-spec:refresh
```

Or run `npm run api-spec --workspace=@pet-sitting/backend` against an already-running dev backend. Workspace consumers (`apps/web`, `apps/admin`, `e2e`) import `api` directly from `@pet-sitting/backend/api-spec` (`api-spec/api.ts` for types + `api-spec/runtime.mjs` for pure-ESM runtime) with zero file copying or syncing.

## Testing & Verification

- `npm run test --workspace=@pet-sitting/backend` — fast unit/function tests via `convex-test` (`edge-runtime`)
- `npm run test:backend:integration` — full isolated ephemeral local `test` lifecycle (`scripts/test-local-backend.ts`: clean temp workspace on `3220`/`3221`, push + typecheck, `IS_TEST=true`, `tests/backend/` integration suite via `vitest.backend.config.mts`, `test:smoke`, cleanup; supports `-- --keep`, `-- --no-smoke`, `-- --check-api-spec`, and `-- --exec "<cmd>"`)
- `npm run test:backend:smoke` — strictly read-only post-deploy smoke tests (`tests/smoke/`, safe for local dev/test and `production`)
- `npm run test:e2e:fullstack:prod` — real full-stack Playwright E2E journeys (`e2e/`) exercising `@pet-sitting/backend`, `@pet-sitting/web`, and `@pet-sitting/admin` together
- `npm run lint --workspace=@pet-sitting/backend` — ESLint with `@convex-dev/eslint-plugin` (`--max-warnings 0`)
- `npm run typecheck --workspace=@pet-sitting/backend` — TypeScript check for both `tsconfig.json` and `convex/tsconfig.json`
- `npm run check` (monorepo root) — full verification gate across all workspaces

## Deploying to Self-Hosted Production

For the single-server PostgreSQL 17 + Caddy **production** setup (tuned for a 2 vCPU / 2 GiB RAM VPS with no remote `test` or `staging` instances), see [`deploy/README.md`](./deploy/README.md).

### GitHub Actions CD & Local CLI Deploy

Merging backend changes into `main` automatically triggers `.github/workflows/deploy-backend.yml` against the GitHub `production` Environment (pair with `main` branch protection requiring the `ci-gate` check; manual `workflow_dispatch` is also supported).

For local CLI deploys, create a gitignored `apps/backend/.env.production` and run from the monorepo root:

```bash
npm run deploy:backend:prod
```

## Read-Only Production MCP Server (`convex-prod`)

Root `.mcp.json` registers a self-hosted-native, strictly read-only MCP server (`convex-prod`, `scripts/mcp-server.ts`) that connects directly to `https://api.homepet.cn` (Convex API) and `https://site.homepet.cn` (Convex HTTP actions) without requiring a Convex Cloud login:

1. Create the gitignored `apps/backend/.env.production` (copy from `apps/backend/.env.example`) with:
   ```dotenv
   CONVEX_SELF_HOSTED_URL=https://api.homepet.cn
   CONVEX_SELF_HOSTED_SITE_URL=https://site.homepet.cn
   CONVEX_SELF_HOSTED_ADMIN_KEY=<your-production-admin-key>
   ```
2. Reload MCP servers in your editor/agent. The `convex-prod` server exposes read-only inspection tools (`status`, `health`, `tables`, `data`, `functionSpec`, `runQuery`, `runOneoffQuery`, `logs`, `envNames`) and intentionally omits mutations, actions, env writes, and secret env values.
