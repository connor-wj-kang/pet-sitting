# MiniProgram Workspace Agent Contract (`@pet-sitting/miniprogram`)

This workspace (`apps/miniprogram`) is part of the `pet-sitting` npm-workspaces monorepo. Follow both the root `AGENTS.md` and the MiniProgram-specific rules below.

## Architecture & Layout

- **Self-contained WeChat MiniProgram root (`miniprogram/`)**: All runtime WeChat assets live under `apps/miniprogram/miniprogram/` (`project.config.json`, `app.json`, `app.ts`, `app.wxss`, `sitemap.json`, `assets/`, `components/`, `pages/`, `utils/`). Open `apps/miniprogram/miniprogram/` directly in WeChat DevTools. Never place tests, configs, `.js` build outputs, `.d.ts` files, or `node_modules` inside `miniprogram/`.
- **Native WeChat TypeScript Support (`useCompilerPlugins: ["typescript"]`)**: All application code under `miniprogram/` is written in strict TypeScript (`.ts`) and compiled on demand by WeChat DevTools (`setting.useCompilerPlugins: ["typescript"]`, `setting.es6: true`, `setting.enhance: true`) and `miniprogram-ci@2` (`useProjectConfig: true`). Because WeChat's native TS compiler uses `@babel/plugin-transform-typescript` without rewriting module extensions, relative imports inside `miniprogram/` use explicit `.js` specifiers (never `.ts` and never bare npm specifiers since `packNpmManually: false`), and `isolatedModules` + `verbatimModuleSyntax` ensure Babel-safe type erasure.
- **Official WeChat Typings & Strict Type-Checking**: `miniprogram-api-typings` (in workspace `devDependencies`, wired via `tsconfig.json` `compilerOptions.types`) provides official `wx`, `App`, `Page`, `Component`, `getApp`, and `getCurrentPages` types. `tsconfig.json` includes `miniprogram/**/*.ts` directly (mapped via `paths: { "@miniprogram/*": ["./miniprogram/*"] }` matching Vitest's `resolve.alias`), so runtime `.ts` modules are the single source of truth for both execution and tests. Unit tests live under `__tests__/**/*.test.ts` and run via Vitest with V8 coverage thresholds.
- **Backend HTTP API Contract**: Connects to `@pet-sitting/backend` Convex HTTP Actions (`http://127.0.0.1:3211` in DevTools `develop`, `https://site.homepet.cn` in production, overridable via `wx.getStorageSync("apiBase")`).
  - Auth: `POST /v1/auth/wechat/login` returns `{ data: { token, profile } }`; all authenticated requests send `Authorization: Bearer <token>` with single-retry silent re-login on HTTP `401`.
  - Uploads: `POST /v1/uploads` (`multipart/form-data`, field `file`) stores files in Convex File Storage and returns `{ data: { storageId, path: "storage:<storageId>", url, filename, mimeType, size } }`. Read responses return full HTTPS `ctx.storage.getUrl()` URLs (`https://api.homepet.cn/api/storage/...`). WeChat MP Console must allowlist `https://site.homepet.cn` (`request` + `uploadFile`) and `https://api.homepet.cn` (`downloadFile`, used by `moment-card.ts` `wx.getImageInfo`).
  - Envelopes: Backend returns `{ data: T }` on success and `{ error: { code, message } }` on errors; `miniprogram/utils/api.ts` and `miniprogram/app.ts` defensively parse both nested and flat payloads.

## Commands

Run from monorepo root (or inside `apps/miniprogram` without `--workspace`):

- `npm run lint --workspace=@pet-sitting/miniprogram` / `lint:fix` — run type-aware ESLint (`--max-warnings 0`, zero inline suppressions)
- `npm run arch:check --workspace=@pet-sitting/miniprogram` — run `dependency-cruiser` cycle and layering checks (`pages/ & components/ → utils/`)
- `npm run typecheck --workspace=@pet-sitting/miniprogram` — run strict `tsc --noEmit` across `miniprogram/**/*.ts`, tests, and configs
- `npm run test --workspace=@pet-sitting/miniprogram` / `test:coverage` — run Vitest unit tests with V8 coverage enforcement
- `npm run build:miniprogram` (or `node scripts/validate-miniprogram.ts`) — validate `app.json` pages, components, `project.config.json` ESM & `useCompilerPlugins: ["typescript"]` settings, WXML tag balance, no stray `.js`/`.d.ts` files, and relative TS imports
- `npm run lint:workflows` — validate `.github/workflows/miniprogram-release.yml` and `.github/workflows/ci.yml` with pinned `actionlint`

## Project Rules & Conventions

- **No harness workarounds or inline suppressions**: Never bypass lint, formatting, Knip, typecheck, coverage, or WXML validation gates. Inline ESLint directives, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, `any`, double assertions, non-null assertions (`!`), `console.log`, and skipped/focused tests are hard-blocked.
- **Code style**: Use `const`, arrow functions (`func-style: "expression"`), `type` over `interface`, `import type`, Prettier formatting, Perfectionist natural sorting, and zero code comments (except `@ts-check` / `TODO`).
- **Keep `project.private.config.json` untracked**: Personal WeChat DevTools overrides must never be committed.
- **Release pipeline**: `.github/workflows/miniprogram-release.yml` runs on `[self-hosted, Linux, X64]` (Node 24+), validates via `scripts/validate-miniprogram.ts`, installs `miniprogram-ci@2` into an isolated temp prefix (`MINIPROGRAM_CI_DIR`), and uploads via `scripts/upload-miniprogram.ts`.
