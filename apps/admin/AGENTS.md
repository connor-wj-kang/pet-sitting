# Admin Workspace Agent Contract (`@pet-sitting/admin`)

This workspace (`apps/admin`) is the operations admin portal in the `pet-sitting` monorepo. Follow the root `AGENTS.md` for universal guardrails, formatting, git hooks, and cross-workspace workflows alongside the admin-specific rules below.

## Architecture & Stack

- **Framework**: Next.js 16.5 App Router (`cacheComponents: true`, `reactCompiler: true`, `partialPrefetching: true`, `typedRoutes: true`, `logging.browserToTerminal: "warn"`, dev port `3002`) with React 19 and strict TypeScript (extending root `tsconfig.base.json`). Use root `.mcp.json` (`next-devtools`) and the `next-dev-loop` skill for live runtime inspection against `npm run dev:admin`.
- **Routes**: 15 operations pages under `app/(console)/` (`/`, `/audits`, `/community`, `/dispatch`, `/disputes`, `/fee-rules`, `/leads`, `/orders`, `/refunds`, `/settlements`, `/user-agreement`, `/users`, `/verifications/identities`, `/verifications/students`, `/withdrawals`), plus `/signin`.
- **Auth & Backend Integration**:
  - **Live mode** (`isLiveAuthEnabled()` from `@/lib/convex-auth`): `app/layout.tsx` mounts `LiveConvexAuthProvider` (`@convex-dev/auth/react`, connecting directly from the browser to `NEXT_PUBLIC_CONVEX_URL` with zero Vercel server hops), `AdminAuthGuard` (`components/auth/admin-auth-guard.tsx`) gates `app/(console)/layout.tsx` and redirects unauthenticated visitors to `/signin`, and `SignInCard` redirects authenticated sessions to `/`.
  - **Mock / offline mode** (`NEXT_PUBLIC_CONVEX_MOCK=true` or unset `NEXT_PUBLIC_CONVEX_URL`): `app/layout.tsx` mounts `ConvexClientProvider` (`components/convex-client-provider.tsx`) backed by zero-network static fixtures (`lib/convex-mock-fixtures.ts`) or a non-strict offline loading fallback.
  - **Direct API contract**: Import `{ api }` from `@pet-sitting/backend/api-spec` when calling `convex/react` hooks (`useQuery`, `usePaginatedQuery`, `useMutation`, `useAction`). Pass `undefined` to omit optional filters rather than sentinel strings like `"ALL"`.
- **State Management**: Zustand v5 per-request vanilla store factories (`stores/app-store.ts`) provided via `"use client"` `StoreProvider` (`components/store-provider.tsx`, `useAppStore`). Never create module-level Zustand singletons in App Router.
- **Styling & UI**: Tailwind CSS v4 (`app/globals.css`), `shadcn/ui` (`base-nova` backed by `@base-ui/react` — use `render`, **never** Radix `asChild`), `lucide-react`, and `cn` from `@/lib/utils`. For any UI design or change, **first design with the `apple-hig` skill and then refine/optimize with the `refactoring-ui` skill**; consult the `shadcn` skill when adding or composing UI components.
- **Testing**:
  - **Unit / Component (Vitest)**: Use `renderWithProviders` and typed Convex mock helpers (`mockQuery`, `mockQueryResolver`, `mockQueryError`, `mockMutation`, `mockAction`) from `@/test-utils/render` instead of ad-hoc `vi.mock("convex/react")`. Prefer `@testing-library/jest-dom` matchers and `@testing-library/user-event` over `fireEvent`, and query Base UI async portals (`option`, `listbox`, `menu`, `menuitem`, `dialog`, `alertdialog`, `tooltip`) with `await screen.findByRole(...)`.
  - **E2E (`e2e/` workspace)**: Keep `e2e/tests/admin/` strictly backendless UI/a11y/theme/overlay/PPR checks (`NEXT_PUBLIC_CONVEX_MOCK=true`); put auth, business-logic, CRUD, filtering/search, pagination, and cross-app reactivity journeys in `e2e/tests/fullstack/`.

## Commands

Run from monorepo root (or inside `apps/admin` without `--workspace`):

- `npm run dev:admin` — start local admin dev server on port `3002` (exposes `/_next/mcp`)
- `npm run check:admin` — fast admin-only verification loop (`lint`, `arch:check`, `typecheck`, `test`)
- `npm run build:admin` — production Next.js build
- `npm run test:e2e:admin` / `npm run test:e2e:admin:prod` — backendless admin UI E2E suite
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — full-stack auth + operations E2E suite
- `npx shadcn@latest add <components...> --yes` (inside `apps/admin`) — add or update `shadcn/ui` primitives

## Admin-Specific Rules & Conventions

- **Official `shadcn/ui` primitives first**: Check `components/ui/` and install missing primitives via `npx shadcn@latest add <components...> --yes` inside `apps/admin`. Import primitives from `@/components/ui/*`; never import `@base-ui/react` directly outside `components/ui/` or `@radix-ui/*` anywhere. Keep `components/ui/` CLI-managed (it receives scoped ESLint overrides, not a blanket ignore), build domain wrappers outside `components/ui/`, and report blockers instead of hand-rolling raw primitives if the registry is unreachable.
- **Styling**: Use semantic design tokens (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `border`) and standard Tailwind scale classes. Forbidden by ESLint: `asChild`, inline `style` props, raw Tailwind palette colors, arbitrary `[...]` values, and module-level `create` from `zustand`.
- **Environment variables**: Read `NEXT_PUBLIC_*` exclusively through `@/lib/env` (including in tests) and declare any `process.env.*` variables in `apps/admin/turbo.json`.
- **Component exports**: Use arrow-function React components with default exports for single-export `.jsx`/`.tsx` files (`import/prefer-default-export`), plus `better-tailwindcss` formatting and `jsx-a11y/recommended`.

## Definition of Done

1. Run `npm run check:admin` during iteration, and run root `npm run check` (zero errors, zero warnings) before reporting completion.
2. For user-facing UI, theme, overlay, or navigation changes, run `npm run test:e2e:admin:prod`.
3. For auth, Convex queries/mutations, `api-spec`, or cross-app workflow changes, run `npm run test:e2e:fullstack:prod`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
