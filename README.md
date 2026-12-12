# Pet Sitting Monorepo

Unified npm-workspaces + **Turborepo** monorepo for **喂宠到家 (Pet Sitting)** — bringing the self-hosted Convex backend, Next.js 16 marketing site, Next.js 16 admin portal, consolidated Playwright E2E suite, and shared ESLint guardrails together with cached parallel task orchestration and zero cross-repo API spec sync boilerplate.

## Workspace Layout

```text
pet-sitting/
├── apps/
│   ├── backend/               # @pet-sitting/backend — Convex backend, VPS deploy/, canonical api-spec
│   ├── web/                   # @pet-sitting/web — Next.js 16.5 marketing site (dev :3000)
│   └── admin/                 # @pet-sitting/admin — Next.js 16.5 leads admin portal (dev :3002)
├── e2e/                       # @pet-sitting/e2e — All Playwright E2E suites (web, admin, fullstack)
├── packages/
│   └── eslint-config/         # @pet-sitting/eslint-config — Shared strict flat ESLint builders
├── scripts/                   # Workspace ESLint runner and Claude post-edit hook
├── turbo.json                 # Turborepo task graph, caching, and strict env configuration (plus apps/*/turbo.json)
└── .github/                   # Composite actions (with .turbo/cache), unified CI/CD, Dependabot, AI skills updater
```

## Prerequisites

- **Node.js**: `>= 24.0.0` (CI runs Node 24)
- **npm**: `>= 11.0.0`
- **Playwright Chromium** (for E2E): `npx playwright install --with-deps chromium`
- **No Docker or Convex cloud account required for local development or testing** — `apps/backend` runs natively via Convex CLI anonymous local deployments.

## Quick Start

Install all workspace dependencies from the monorepo root:

```bash
npm ci
```

Start the local Convex backend (`:3210` / `:3211`), marketing site (`:3000`), and admin portal (`:3002`) together via Turborepo:

```bash
npm run dev
```

Or run individual workspaces:

```bash
npm run dev:backend   # Convex local dev (:3210 / :3211, persistent SQLite in apps/backend/.convex/)
npm run dev:web       # Next.js marketing site (http://localhost:3000)
npm run dev:admin     # Next.js admin portal (http://localhost:3002)
```

## Direct Convex API Contract (`@pet-sitting/backend/api-spec`)

`apps/backend/api-spec/api.ts` is the single generated TypeScript API contract for the entire monorepo, exposed directly as `@pet-sitting/backend/api-spec` (backed by the static pure-ESM `apps/backend/api-spec/runtime.mjs`). `apps/web`, `apps/admin`, and `e2e` import `{ api }` directly from `"@pet-sitting/backend/api-spec"` — no manual copy/sync scripts needed.

When public Convex functions change in `apps/backend/convex/`:

```bash
npm run api-spec:refresh
npm run test:backend:integration -- --check-api-spec
```

## Verification & Quality Gates

| Command                                                | Description                                                                                                                    |
| :----------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                        | Full local/pre-push gate: `lint` + `format:check` + `knip` + `typecheck` + `test` + `build`                                    |
| `npm run lint` / `npm run lint:fix`                    | Strict ESLint (`--max-warnings 0`, `noInlineConfig`) in parallel via Turborepo across root + all 4 workspaces                  |
| `npm run format` / `npm run format:check`              | Prettier formatting across the entire repository                                                                               |
| `npm run knip`                                         | Unified workspace-aware dead-code and dependency audit                                                                         |
| `npm run typecheck`                                    | Cached parallel TypeScript checks via Turborepo across backend (`tsconfig.json` + `convex/tsconfig.json`), web, admin, and e2e |
| `npm run test`                                         | Cached parallel Vitest unit tests via Turborepo across all 4 workspaces                                                        |
| `npm run test:backend:integration -- --check-api-spec` | Isolated ephemeral Convex CLI backend integration + smoke tests + API spec freshness check                                     |
| `npm run build`                                        | Cached parallel Next.js production builds via Turborepo for `apps/web` and `apps/admin`                                        |

## Playwright E2E Suites (`e2e/`)

All Playwright tests run from the consolidated `@pet-sitting/e2e` workspace with isolated ports and report directories (`e2e/playwright-report/{web,admin,fullstack}`):

| Suite                   | Fast Dev Mode                | Production / CI Parity Mode       | Coverage                                                                                                                                                                                                    |
| :---------------------- | :--------------------------- | :-------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web (backendless)**   | `npm run test:e2e:web`       | `npm run test:e2e:web:prod`       | Backendless desktop + mobile UI only: WCAG 2.1 AA a11y, FAQ interaction, Next.js `instant()` PPR                                                                                                            |
| **Admin (backendless)** | `npm run test:e2e:admin`     | `npm run test:e2e:admin:prod`     | Backendless desktop + mobile UI only (`NEXT_PUBLIC_CONVEX_MOCK=true` static fixtures): dark mode, overlay visibility, empty state, a11y, `instant()` PPR                                                    |
| **Full-Stack (real)**   | `npm run test:e2e:fullstack` | `npm run test:e2e:fullstack:prod` | All business logic, CRUD, and API flows against live ephemeral Convex (`:3220`) + real `web` (`:3001`) + real `admin` (`:3002`, `MOCK=false`): realtime, rate limits, aggregates, search, cursor pagination |
| **All suites**          | `npm run test:e2e`           | `npm run test:e2e:prod`           | Runs `web` -> `admin` -> `fullstack` sequentially                                                                                                                                                           |

## CI/CD & Branch Protection

- **`.github/workflows/ci.yml`**: Runs on pushes and PRs to `main` (`commitlint`, `format-and-knip`, 4-workspace `workspace-static` and `unit-tests` matrices, `backend-integration` with `--check-api-spec`, `build-web` -> `e2e-web`, `build-admin` -> `e2e-admin`, and `e2e-fullstack` on every PR). Configure **`CI Gate`** as the required status check on `main` branch protection.
- **`.github/workflows/deploy-backend.yml`**: Deploys `apps/backend` to self-hosted production (`environment: production`) on backend changes merged to `main` (or manual dispatch), verifies API spec alignment, and runs read-only smoke tests.
- **`.github/workflows/update-ai-skills.yml`**: Weekly scheduled PR refreshing Convex AI guidelines and root agent skills.
- **`.github/dependabot.yml`**: Weekly grouped updates for GitHub Actions and npm dependencies.

## Production Deployment

- **Self-hosted Convex backend (VPS + PostgreSQL 17 + Caddy, `homepet.cn`)**: See [`apps/backend/deploy/README.md`](apps/backend/deploy/README.md) and `npm run deploy:backend:prod` (`api.homepet.cn` / `site.homepet.cn` / `dashboard.homepet.cn`).
- **Marketing site (`apps/web`, `https://www.homepet.app`)**: Deploy on Vercel (set Root Directory to `apps/web`, `NEXT_PUBLIC_SITE_URL=https://www.homepet.app`, `NEXT_PUBLIC_CONVEX_URL=https://api.homepet.cn`) or build the monorepo Docker image with `docker build -f apps/web/Dockerfile .`.
- **Admin portal (`apps/admin`)**: Deploy on Vercel (set Root Directory to `apps/admin`) with `NEXT_PUBLIC_CONVEX_URL` configured and `NEXT_PUBLIC_CONVEX_MOCK=false`.
