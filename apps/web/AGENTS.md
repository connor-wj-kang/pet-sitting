# Web Workspace Agent Contract (`apps/web`, `@pet-sitting/web`)

This workspace (`apps/web`) is the public marketing site in the `pet-sitting` monorepo. Follow the root `AGENTS.md` for universal guardrails, formatting, git hooks, and cross-workspace workflows alongside the web-specific rules below.

## Architecture & Stack

- **Framework**: Next.js 16.5 App Router (`cacheComponents: true`, `reactCompiler: true`, `partialPrefetching: true`, `typedRoutes: true`, `logging.browserToTerminal: "warn"`, `turbopack.root` & `outputFileTracingRoot` set to the monorepo root, Docker `output: "standalone"` when not on Vercel or running `EXPOSE_TESTING_API=1`) with React 19 and strict TypeScript (extending root `tsconfig.base.json`). Use root `.mcp.json` (`next-devtools`) and the `next-dev-loop` skill for live runtime inspection against `npm run dev:web`.
- **API & Deployment**: Public marketing site for 喂宠到家 (`https://www.homepet.app` in production — distinct from the `homepet.cn` backend server domains) with lead capture via `@pet-sitting/backend` using `ConvexHttpClient` (`lib/api.ts`) and direct workspace contract `@pet-sitting/backend/api-spec`. Browser requests read validated `publicEnv.convexUrl` from `@/lib/env` (production `https://api.homepet.cn`, falling back to `http://127.0.0.1:3210` in `lib/api.ts` whenever `NEXT_PUBLIC_CONVEX_URL` is unset). Canonical SEO origin is derived in `lib/site.ts` from `publicEnv.siteUrl`, `VERCEL_URL`, or `http://localhost:3000`. Vercel Analytics and Speed Insights mount in `app/layout.tsx`.
- **Styling, Motion & UI**: Tailwind CSS v4 (`app/globals.css`), `shadcn/ui` (`base-nova` backed by `@base-ui/react` — use `render`, **never** Radix `asChild`), `lucide-react`, `motion/react` inside `MotionProvider` (`reducedMotion="user"`), and `cn` from `@/lib/utils`. For any UI design or change, **first design with the `apple-hig` skill and then refine/optimize with the `refactoring-ui` skill**; consult the `shadcn` skill when adding or composing UI components.
- **Testing**:
  - **Unit / Component (Vitest)**: Use `renderWithProviders` from `@/test-utils/render` (mounts `MotionProvider` + pre-configured `userEvent`). Prefer `@testing-library/jest-dom` matchers and `@testing-library/user-event` over `fireEvent`, and query Base UI async portals (`option`, `listbox`, `menu`, `menuitem`, `dialog`, `alertdialog`, `tooltip`) with `await screen.findByRole(...)`.
  - **Consolidated E2E (`e2e/` workspace)**: Use `e2e/tests/web/` strictly for backendless UI/a11y/PPR checks, and `e2e/tests/fullstack/` for lead submission, validation, rate-limiting, and real Convex + admin reactivity. Use Playwright (not Vitest) for `async` Server Components, and prefer visibility-aware locators (`getByRole`) because `cacheComponents` can retain hidden routes in the DOM.

## Commands

Run from monorepo root (or inside `apps/web` without `--workspace`):

- `npm run dev:web` — start local dev server on port `3000` (exposes `/_next/mcp`)
- `npm run check:web` — fast web-only verification loop (`lint`, `arch:check`, `typecheck`, `test`)
- `npm run build:web` — production Next.js build
- `npm run test:e2e:web` / `npm run test:e2e:web:prod` — backendless web UI E2E suite
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — real full-stack lead-capture E2E suite
- `npx shadcn@latest add <components...> --yes` (inside `apps/web`) — add or update `shadcn/ui` primitives

## Web-Specific Rules & Conventions

- **Official `shadcn/ui` primitives first**: Check `components/ui/` and install missing primitives via `npx shadcn@latest add <components...> --yes` inside `apps/web`. Import primitives from `@/components/ui/*`; never import `@base-ui/react` directly outside `components/ui/` or `@radix-ui/*` anywhere. Keep `components/ui/` CLI-managed (it receives scoped ESLint overrides, not a blanket ignore), build domain wrappers outside `components/ui/`, and report blockers instead of hand-rolling raw primitives if the registry is unreachable.
- **Styling**: Compose UI from `@/components/ui/*`, standard Tailwind scale classes, and semantic design tokens in `app/globals.css` (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `bg-trust`, `border`). Forbidden by ESLint: `asChild`, inline `style` props, raw Tailwind palette colors, and arbitrary `[...]` values.
- **Environment variables**: Read `NEXT_PUBLIC_*` exclusively through `@/lib/env` (including in tests) and declare any `process.env.*` variables in `apps/web/turbo.json`.
- **Component exports**: Use arrow-function React components with default exports for single-export `.jsx`/`.tsx` files (`import/prefer-default-export`), plus `better-tailwindcss` formatting and `jsx-a11y/recommended`.

## Definition of Done

1. Run `npm run check:web` during iteration, and run root `npm run check` (zero errors, zero warnings) before reporting completion.
2. For user-facing UI, layout, or navigation changes, run `npm run test:e2e:web:prod`.
3. For Convex API integration, lead submission, error-handling, or `@pet-sitting/backend/api-spec` changes, run `npm run test:e2e:fullstack:prod`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
