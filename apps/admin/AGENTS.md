# Admin Workspace Agent Contract (`@pet-sitting/admin`)

This workspace (`apps/admin`) is part of the `pet-sitting` npm-workspaces monorepo. Follow both the root `AGENTS.md` and the admin-specific rules below.

## Architecture & Stack

- **Framework**: Next.js 16.5 App Router (`cacheComponents: true`, `reactCompiler: true`, `partialPrefetching: true`, `typedRoutes: true`, `logging.browserToTerminal: "warn"`, dev server on port `3002`) with React 19 and strict TypeScript (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Use root `.mcp.json` (`next-devtools-mcp`) and the `next-dev-loop` skill for live runtime/compilation inspection against `npm run dev:admin`.
- **Backend Integration**: Connects to the `@pet-sitting/backend` workspace (`apps/backend`) via `ConvexClientProvider` (`components/convex-client-provider.tsx`, reading validated `publicEnv.convexUrl` and `publicEnv.convexMockMode` from `@/lib/env`) and imports the typed Convex API contract directly from `@pet-sitting/backend/api-spec` (zero cross-repo spec copies or sync scripts; run `npm run api-spec:refresh` at the monorepo root whenever public Convex functions change in `apps/backend`). When `NEXT_PUBLIC_CONVEX_MOCK=true`, `ConvexClientProvider` mounts a zero-network typed mock client seeded from `lib/convex-mock-fixtures.ts`; when neither URL nor mock mode is set, it falls back to an offline mock provider so Convex hooks stay in loading state instead of crashing.
- **State Management**: Zustand v5 using per-request vanilla store factories (`stores/app-store.ts`) provided via a `"use client"` React Context provider (`components/store-provider.tsx`, `useAppStore`). Avoid module-level singleton stores in Next.js App Router to prevent cross-request state leakage.
- **Styling & UI**: Tailwind CSS v4 (`app/globals.css`), `shadcn/ui` (`base-nova` style backed by `@base-ui/react` — use the `render` prop, **not** Radix `asChild`), `lucide-react` icons, and `cn` from `@/lib/utils`. Use the project `shadcn` skill (root `.agents/skills/shadcn/SKILL.md`) when adding or composing UI components.
- **Testing**:
  - **Unit / Component (Vitest)**: Use `renderWithProviders` and typed Convex mock helpers (`mockQuery`, `mockQueryResolver`, `mockQueryError`, `mockMutation`, `mockAction`) from `@/test-utils/render` instead of ad-hoc `vi.mock("convex/react")`. Prefer `@testing-library/jest-dom` matchers (`toBeVisible`, `toHaveTextContent`) and `@testing-library/user-event` (`user.click`, `user.keyboard`) over `fireEvent`, and always query Base UI async overlays/portals (`option`, `listbox`, `menu`, `menuitem`, `dialog`, `alertdialog`, `tooltip`) with `await screen.findByRole(...)` (enforced by `eslint-plugin-testing-library` and ESLint AST guardrails).
  - **E2E (Playwright in `e2e/` workspace)**: All Playwright E2E tests live in the consolidated `e2e/` (`@pet-sitting/e2e`) workspace. Keep `e2e/tests/admin/` strictly backendless UI/a11y/theme/overlay/PPR checks (`NEXT_PUBLIC_CONVEX_MOCK=true` + `EXPOSE_TESTING_API=1`) via `npm run test:e2e:admin` (`next dev`) or `npm run test:e2e:admin:prod` (`next start`, exact CI parity), and put all business-logic, CRUD, API, filtering/search, pagination, and cross-app reactivity journeys (`web` → `backend` → `admin`) in `e2e/tests/fullstack/` via `npm run test:e2e:fullstack` or `npm run test:e2e:fullstack:prod` from the monorepo root.

## Commands

Run from monorepo root (or inside `apps/admin` without `--workspace`):

- `npm run dev:admin` — start local admin dev server on port `3002` (exposes `/_next/mcp` and forwards browser warnings/errors to terminal)
- `npm run lint --workspace=@pet-sitting/admin` / `lint:fix` — run ESLint (`--max-warnings 0`, type-aware TS, full `jsx-a11y`, Tailwind & architecture guardrails)
- `npm run arch:check --workspace=@pet-sitting/admin` — run `dependency-cruiser` circular dependency and layering checks (`app/ → components/ → hooks/ & stores/ → lib/`)
- `npm run typecheck --workspace=@pet-sitting/admin` — generate route types and typecheck (`next typegen && tsc --noEmit`)
- `npm run test --workspace=@pet-sitting/admin` / `npm run test:coverage --workspace=@pet-sitting/admin` — run Vitest unit/component tests (with optional V8 coverage thresholds)
- `npm run build:admin` — production Next.js build
- `npm run test:e2e:admin` / `npm run test:e2e:admin:prod` — run backendless admin UI Playwright E2E suite (desktop + mobile)
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — run full-stack cross-app Playwright E2E suite against an ephemeral local Convex backend
- `npm run check` — full monorepo verification gate (`lint`, `lint:workflows`, `format:check`, `knip`, `arch:check`, `typecheck`, `test:coverage`, `build`)
- `npx shadcn@latest add <components...> --yes` (from `apps/admin`) — add or update `shadcn/ui` primitives non-interactively

## Project Rules & Conventions

- **Build UI with official `shadcn/ui` components first**: Before implementing any UI primitive (such as `Dialog`, `Sheet`, `AlertDialog`, `Tabs`, `Switch`, `Card`, `Badge`, `Alert`, `Table`, `Input`, `Textarea`, `Select`, `Field`, `Skeleton`, `Empty`, `Sidebar`, `Toast`, `Separator`, `Tooltip`, or `Popover`), check `components/ui/` and install missing components via `npx shadcn@latest add <components...> --yes` inside `apps/admin`. Import primitives from `@/components/ui/*` rather than importing `@base-ui/react` directly or hand-rolling parallel primitives from raw HTML under `components/`. Keep `components/ui/` managed via the `shadcn` CLI (`add`, `apply`, `init`), put domain wrappers/feature components outside `components/ui/` composing `@/components/ui/*`, and customize tokens in `app/globals.css` and `components.json`. If `npx shadcn@latest add` fails due to network or sandbox restrictions, report the blocker or request network access instead of silently rewriting primitives from `@base-ui/react`.
- **Convex API consumption**: Import `api` from `@pet-sitting/backend/api-spec` when using `convex/react` hooks (`useQuery`, `usePaginatedQuery`, `useMutation`, `useAction`). Never import `convex/_generated/*`, `@/convex/*`, `../backend/**`, or `@pet-sitting/backend/convex/*` directly. Consume paginated backend list queries with `usePaginatedQuery` (and pass `undefined` to omit optional filters rather than sentinel strings like `"ALL"`). Backend schema, queries, mutations, and deployments belong in `apps/backend`.
- **Environment variables**: Read `NEXT_PUBLIC_*` variables exclusively through `@/lib/env` (never scatter `process.env.NEXT_PUBLIC_*` reads across app/components).
- **Prefer default `shadcn/ui` styling**: Compose UI from installed `@/components/ui/*` components and their built-in variants/sizes. Use `className` primarily for layout and spacing (`flex`, `grid`, `gap-*`, width/alignment). Use semantic tokens (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `border`) rather than raw colors, arbitrary values, manual `dark:` overrides, inline styles, or ad-hoc CSS.
- **No harness workarounds or inline suppressions**: Never bypass lint, typecheck, formatting, dead-code, coverage, or test gates. Inline suppression directives (`eslint-disable*`, `/* eslint ... */`, `/* global ... */`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `prettier-ignore`, `v8`/`c8`/`istanbul ignore`, `knip-ignore`, etc.) are disabled at the ESLint engine level (`noInlineConfig: true`) and rejected by `no-comments/disallowComments` and `@typescript-eslint/ban-ts-comment`. Never cheat strict types with `any`, double assertions (`as unknown as ...`), or non-null assertions (`!`), never skip or focus tests (`test.skip`, `test.only`, `test.fixme`, `describe.skip`, etc.), and never weaken harness configs (`eslint.config.mjs`, `tsconfig.json`, hooks, CI) to make checks pass — always fix the underlying root cause.
- **ESLint-enforced code style & architectural guardrails**:
  - Inherits `@pet-sitting/eslint-config` strict base, type-aware TS, and test-guard configs.
  - Use `const`, arrow functions (`func-style: "expression"`), arrow-function React components, `type` over `interface`, and `import type` for type-only imports.
  - Use default exports for single-export `.jsx`/`.tsx` files (`import/prefer-default-export` with `target: "single"`).
  - Type-aware async safety (`no-floating-promises`, `no-misused-promises`, `await-thenable`, `switch-exhaustiveness-check`, `no-unnecessary-type-assertion`) and full `jsx-a11y/recommended` accessibility rules are enforced as errors.
  - Forbidden patterns enforced by ESLint: `create` from `zustand`, direct `@base-ui/react` imports outside `components/ui/`, `@radix-ui/*` imports, `convex/_generated/*` / `@/convex/*` / `../backend/**` / `@pet-sitting/backend/convex/*` imports, `asChild` prop, inline `style` prop, raw Tailwind palette colors, arbitrary `[...]` Tailwind values, direct `process.env.NEXT_PUBLIC_*` outside `lib/env.ts`, `any`, double type assertions (`as unknown as ...`), non-null assertions (`!`), `console.log`, and skipped/focused tests.
  - Follow Prettier formatting, Perfectionist natural sorting, and `better-tailwindcss` formatting.
  - Avoid comments; only `@ts-check` and `TODO` comments are allowed.
- **Commits**: Follow Conventional Commits strictly (`commitlint --strict`), e.g. `feat:`, `fix:`, `chore:`, `docs:`, `test:`.

## Definition of Done

- Before reporting completion, run `npm run lint --workspace=@pet-sitting/admin`, `npm run typecheck --workspace=@pet-sitting/admin`, `npm run test --workspace=@pet-sitting/admin`, plus root `npm run format:check && npm run knip`.
- For route, layout, config, or dependency changes, also run `npm run build:admin` (or root `npm run check`).
- For user-facing UI or navigation changes, also run `npm run test:e2e:admin:prod` (or `npm run test:e2e:admin` against `next dev`) to verify rendered output, accessibility, and zero console/page errors.
- For Convex queries/mutations, `api-spec`, or cross-app lead workflow changes, also run `npm run test:e2e:fullstack:prod` (or `npm run test:e2e:fullstack` during iteration) from the monorepo root to verify real full-stack behavior across `apps/web`, `apps/backend`, and `apps/admin`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
