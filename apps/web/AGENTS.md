# Web Workspace Agent Contract (`apps/web`, `@pet-sitting/web`)

See also the monorepo root `AGENTS.md` for repository-wide rules, hooks, and cross-workspace workflows.

## Architecture & Stack

- **Framework**: Next.js 16.5 App Router (`cacheComponents: true`, `reactCompiler: true`, `partialPrefetching: true`, `typedRoutes: true`, `logging.browserToTerminal: "warn"`, `turbopack.root` & `outputFileTracingRoot` set to the monorepo root, Docker `output: "standalone"` when not on Vercel or running `EXPOSE_TESTING_API=1`) with React 19 and strict TypeScript (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Use the root `.mcp.json` (`next-devtools-mcp`) and the `next-dev-loop` skill for live runtime/compilation inspection against `npm run dev:web` (or `npm run dev` inside `apps/web`).
- **API & Deployment**: Public marketing site for 喂宠到家 with lead capture via the self-hosted Convex backend (`apps/backend`, `@pet-sitting/backend`) using `ConvexHttpClient` (`lib/api.ts`) and the direct workspace contract `@pet-sitting/backend/api-spec` (zero vendored copies or cross-repo sync; refresh the backend contract from monorepo root via `npm run api-spec:refresh`). Browser requests read validated `publicEnv.convexUrl` from `@/lib/env` (defaults to `http://127.0.0.1:3210` in local dev). Canonical SEO origin is derived in `lib/site.ts` from validated `publicEnv.siteUrl`, `VERCEL_URL`, or `http://localhost:3000`. Vercel Analytics and Speed Insights mount in `app/layout.tsx`.
- **Styling, Motion & UI**: Tailwind CSS v4 (`app/globals.css`), `shadcn/ui` (`base-nova` style backed by `@base-ui/react` — use the `render` prop, **not** Radix `asChild`), `lucide-react` icons, `motion/react` wrapped in `MotionProvider` (`reducedMotion="user"`), and `cn` from `@/lib/utils`. Use the root `shadcn` skill (`.agents/skills/shadcn/SKILL.md`) when adding or composing UI components.
- **Testing**:
  - **Unit / Component (Vitest)**: Use `renderWithProviders` from `@/test-utils/render` to mount components inside `MotionProvider` with a pre-configured `userEvent` instance. Prefer `@testing-library/jest-dom` matchers (`toBeVisible`, `toHaveTextContent`, `toHaveAttribute`) and `@testing-library/user-event` (`user.click`, `user.type`, `user.keyboard`) over `fireEvent`, and always query Base UI async overlays/portals (`option`, `listbox`, `menu`, `menuitem`, `dialog`, `alertdialog`, `tooltip`) with `await screen.findByRole(...)` (enforced by `eslint-plugin-testing-library` and ESLint AST guardrails).
  - **Consolidated E2E (`e2e/` workspace)**: All Playwright E2E suites live in the monorepo `e2e/` workspace and are run from the monorepo root:
    - Fast backendless web UI / WCAG 2.1 AA / Next.js 16 `instant()` static-shell suite (`e2e/tests/web/`, UI-only — no mocked API/CRUD): `npm run test:e2e:web` (`next dev`) or `npm run test:e2e:web:prod` (`next start`, exact CI parity).
    - Full-stack real Convex + web + admin journeys for all business logic, CRUD, validation, rate-limiting, and API flows (`e2e/tests/fullstack/`): `npm run test:e2e:fullstack` or `npm run test:e2e:fullstack:prod` (or `npm run test:e2e` / `npm run test:e2e:prod` to run all suites).
    - Use Playwright (not Vitest) for `async` Server Components, and prefer visibility-aware locators (`getByRole`) because `cacheComponents` can keep previous routes hidden in the DOM.

## Commands

Run from `apps/web` (or via `npm --workspace=@pet-sitting/web run <script>` from the monorepo root):

- `npm run dev` — start local dev server on port 3000 (exposes `/_next/mcp` and forwards browser warnings/errors to terminal)
- `npm run lint` / `npm run lint:fix` — run ESLint (`--max-warnings 0`, type-aware TS, full `jsx-a11y`, Tailwind & architecture guardrails)
- `npm run arch:check` — run `dependency-cruiser` circular dependency and layering checks (`app/ → components/ → lib/`, no `components/ui/*` importing feature components)
- `npm run typecheck` — generate route types and typecheck (`next typegen && tsc --noEmit`)
- `npm run test` / `npm run test:coverage` / `npm run test:watch` — run Vitest unit tests (single run / V8 coverage with thresholds / watch)
- `npm run build` — production Next.js build
- `npx shadcn@latest add <components...> --yes` — add or update `shadcn/ui` primitives non-interactively (run inside `apps/web`)

Run from the monorepo root:

- `npm run format` / `npm run format:check` — format / check formatting with Prettier across all workspaces
- `npm run knip` — detect unused files, exports, types, and dependencies across all workspaces
- `npm run check` — full verification gate (`lint` + `lint:workflows` + `format:check` + `knip` + `arch:check` + `typecheck` + `test:coverage` + `build`)
- `npm run test:e2e:web` / `npm run test:e2e:web:prod` — run backendless web Playwright E2E tests in Chromium desktop + mobile
- `npm run test:e2e:fullstack` / `npm run test:e2e:fullstack:prod` — run real full-stack Playwright E2E tests against an ephemeral Convex backend, `apps/web`, and `apps/admin`
- `npm run api-spec:refresh` — regenerate `apps/backend/api-spec/api.ts` after changing public Convex functions

## Project Rules & Conventions

- **Build UI with official `shadcn/ui` components first**: Before implementing any UI primitive (such as `Dialog`, `Sheet`, `AlertDialog`, `Tabs`, `Switch`, `Card`, `Badge`, `Alert`, `Table`, `Input`, `Textarea`, `Select`, `Field`, `Skeleton`, `Empty`, `Sidebar`, `Toast`, `Separator`, `Tooltip`, or `Popover`), check `components/ui/` and install missing components via `npx shadcn@latest add <components...> --yes` inside `apps/web`. Import primitives from `@/components/ui/*` rather than importing `@base-ui/react` directly or hand-rolling parallel primitives from raw HTML under `components/`. Keep `components/ui/` managed via the `shadcn` CLI (`add`, `apply`, `init`), put domain wrappers/feature components outside `components/ui/` composing `@/components/ui/*`, and customize tokens in `app/globals.css` and `components.json`. If `npx shadcn@latest add` fails due to network or sandbox restrictions, report the blocker or request network access instead of silently rewriting primitives from `@base-ui/react`.
- **Environment variables**: Read `NEXT_PUBLIC_*` variables exclusively through `@/lib/env` (never scatter `process.env.NEXT_PUBLIC_*` reads across `app/`, `components/`, or `lib/`).
- **Prefer default `shadcn/ui` & standard Tailwind styling**: Compose UI from installed `@/components/ui/*` components, standard Tailwind scale classes, and semantic design tokens in `app/globals.css` (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `bg-trust`, `border`, etc.) rather than raw palette colors, arbitrary `[...]` Tailwind values, inline `style` props, or ad-hoc CSS utilities.
- **No harness workarounds or inline suppressions**: Never bypass lint, typecheck, formatting, dead-code, coverage, or test gates. Inline suppression directives (`eslint-disable*`, `/* eslint ... */`, `/* global ... */`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `prettier-ignore`, `v8`/`c8`/`istanbul ignore`, `knip-ignore`, etc.) are disabled at the ESLint engine level (`noInlineConfig: true`) and rejected by `no-comments/disallowComments` and `@typescript-eslint/ban-ts-comment`. Never cheat strict types with `any`, double assertions (`as unknown as ...`), or non-null assertions (`!`), never skip or focus tests (`test.skip`, `test.only`, `test.fixme`, `describe.skip`, etc.), and never weaken harness configs (`eslint.config.mjs`, `tsconfig.json`, hooks, CI) to make checks pass — always fix the underlying root cause.
- **ESLint-enforced code style & architectural guardrails**:
  - Use `const`, arrow functions (`func-style: "expression"`), arrow-function React components, `type` over `interface`, and `import type` for type-only imports.
  - Use default exports for single-export `.jsx`/`.tsx` files (`import/prefer-default-export` with `target: "single"`).
  - Type-aware async safety (`no-floating-promises`, `no-misused-promises`, `await-thenable`, `switch-exhaustiveness-check`, `no-unnecessary-type-assertion`) and full `jsx-a11y/recommended` accessibility rules are enforced as errors.
  - Forbidden patterns enforced by ESLint: direct `@base-ui/react` imports outside `components/ui/`, `@radix-ui/*` imports, `convex/_generated/*` / `@/convex/*` / `@/api-spec/*` / deep `../backend/**` / `@pet-sitting/backend/convex/*` imports (use `@pet-sitting/backend/api-spec`), `asChild` prop, inline `style` prop, raw Tailwind palette colors, arbitrary `[...]` Tailwind values, direct `process.env.NEXT_PUBLIC_*` outside `lib/env.ts`, `any`, double type assertions (`as unknown as ...`), non-null assertions (`!`), `console.log`, and skipped/focused tests.
  - Follow Prettier formatting, Perfectionist natural sorting, and `better-tailwindcss` formatting.
  - Avoid comments; only `@ts-check` and `TODO` comments are allowed.
- **Commits**: Follow Conventional Commits strictly (`commitlint --strict`), e.g. `feat:`, `fix:`, `chore:`, `docs:`, `test:`.

## Definition of Done

- Before reporting completion, run `npm run lint --workspace=@pet-sitting/web`, `npm run typecheck --workspace=@pet-sitting/web`, `npm run test --workspace=@pet-sitting/web`, plus `npm run format:check` and `npm run knip` from the monorepo root.
- For route, layout, config, or dependency changes, also run `npm run build:web` (or run `npm run check` from the monorepo root).
- For user-facing UI or navigation changes, also run `npm run test:e2e:web:prod` (or `npm run test:e2e:web` against `next dev`) from the monorepo root to verify rendered output, accessibility, and zero console/page errors.
- For Convex API integration, lead submission, error-handling, or `@pet-sitting/backend/api-spec` changes, also run `npm run test:e2e:fullstack:prod` (or `npm run test:e2e:fullstack` during iteration) from the monorepo root to verify real end-to-end persistence and `apps/admin` reactivity.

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
