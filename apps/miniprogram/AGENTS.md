# MiniProgram Workspace Agent Contract (`@pet-sitting/miniprogram`)

This workspace (`apps/miniprogram`) is part of the `pet-sitting` npm-workspaces monorepo. Follow both the root `AGENTS.md` and the MiniProgram-specific rules below.

## Architecture & Layout

- **Self-contained WeChat MiniProgram root (`miniprogram/`)**: All runtime WeChat assets live under `apps/miniprogram/miniprogram/` (`project.config.json`, `app.json`, `app.js`, `app.wxss`, `sitemap.json`, `assets/`, `components/`, `pages/`, `utils/`). Open `apps/miniprogram/miniprogram/` directly in WeChat DevTools. Never place tests, configs, `.d.ts` files, or `node_modules` inside `miniprogram/`.
- **ES Modules in MiniProgram JS**: All `.js` files under `miniprogram/` use ES module syntax (`import` / `export` with explicit `.js` relative paths), compiled by WeChat DevTools (`setting.es6: true`, `setting.enhance: true`) and `miniprogram-ci@2`. Never introduce bare npm specifiers inside `miniprogram/` (`packNpmManually: false`).
- **Backend HTTP API Contract**: Connects to `@pet-sitting/backend` Convex HTTP Actions (`http://127.0.0.1:3211` in DevTools `develop`, `https://site.homepet.cn` in production, overridable via `wx.getStorageSync("apiBase")`).
  - Auth: `POST /v1/auth/wechat/login` returns `{ data: { token, profile } }`; all authenticated requests send `Authorization: Bearer <token>` with single-retry silent re-login on HTTP `401`.
  - Uploads: `POST /v1/uploads` (`multipart/form-data`, field `file`) stores files in Convex File Storage and returns `{ data: { storageId, path: "storage:<storageId>", url, filename, mimeType, size } }`. Read responses return full HTTPS `ctx.storage.getUrl()` URLs (`https://api.homepet.cn/api/storage/...`). WeChat MP Console must allowlist `https://site.homepet.cn` (`request` + `uploadFile`) and `https://api.homepet.cn` (`downloadFile`, used by `moment-card.js` `wx.getImageInfo`).
  - Envelopes: Backend returns `{ data: T }` on success and `{ error: { code, message } }` on errors; `miniprogram/utils/api.js` and `miniprogram/app.js` defensively parse both nested and flat payloads.
- **Type Declarations & Unit Tests**: Strict TypeScript declarations for `miniprogram/utils/*.js` (and `miniprogram/app.js`) live outside `miniprogram/` under `types/miniprogram/**/*.d.ts` (mapped via `tsconfig.json` `paths: { "@miniprogram/*": ["./types/miniprogram/*"] }` and Vitest `resolve.alias`). Unit tests live under `__tests__/**/*.test.ts` and run via Vitest with V8 coverage thresholds.

## Commands

Run from monorepo root (or inside `apps/miniprogram` without `--workspace`):

- `npm run lint --workspace=@pet-sitting/miniprogram` / `lint:fix` — run ESLint (`--max-warnings 0`, zero inline suppressions, WeChat runtime globals)
- `npm run arch:check --workspace=@pet-sitting/miniprogram` — run `dependency-cruiser` cycle and layering checks (`pages/ & components/ → utils/`)
- `npm run typecheck --workspace=@pet-sitting/miniprogram` — run strict `tsc --noEmit` on tests, configs, and utility declarations
- `npm run test --workspace=@pet-sitting/miniprogram` / `test:coverage` — run Vitest unit tests with V8 coverage enforcement
- `npm run build:miniprogram` (or `node scripts/validate-miniprogram.mjs`) — validate `app.json` pages, components, `project.config.json` ESM settings, WXML tag balance, and relative JS imports
- `npm run lint:workflows` — validate `.github/workflows/miniprogram-release.yml` and `.github/workflows/ci.yml` with pinned `actionlint`

## Project Rules & Conventions

- **No harness workarounds or inline suppressions**: Never bypass lint, formatting, Knip, typecheck, coverage, or WXML validation gates. Inline ESLint directives, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, `any`, double assertions, non-null assertions (`!`), `console.log`, and skipped/focused tests are hard-blocked.
- **Code style**: Use `const`, arrow functions (`func-style: "expression"`), Prettier formatting, Perfectionist natural sorting, and zero code comments (except `@ts-check` / `TODO`).
- **Keep `project.private.config.json` untracked**: Personal WeChat DevTools overrides must never be committed.
- **Release pipeline**: `.github/workflows/miniprogram-release.yml` runs on `[self-hosted, Linux, X64]`, validates via `scripts/validate-miniprogram.mjs`, installs `miniprogram-ci@2` into an isolated temp prefix (`MINIPROGRAM_CI_DIR`), and uploads via `scripts/upload-miniprogram.mjs`.
