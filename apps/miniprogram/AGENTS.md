# MiniProgram Workspace Agent Contract (`@pet-sitting/miniprogram`)

This workspace (`apps/miniprogram`) is the WeChat MiniProgram in the `pet-sitting` monorepo. Follow the root `AGENTS.md` for universal guardrails, formatting, git hooks, and cross-workspace workflows alongside the MiniProgram-specific rules below.

## Architecture & Layout

- **Self-contained WeChat MiniProgram root (`miniprogram/`)**: All runtime WeChat assets live under `apps/miniprogram/miniprogram/` (`project.config.json`, `app.json`, `app.ts`, `app.wxss`, `sitemap.json`, `assets/`, `components/`, `pages/`, `utils/`). Open `apps/miniprogram/miniprogram/` directly in WeChat DevTools. Never place tests, configs, `.js` build outputs, `.d.ts` files, or `node_modules` inside `miniprogram/`.
- **Native WeChat TypeScript Support (`useCompilerPlugins: ["typescript"]`)**: All application code under `miniprogram/` is written in strict TypeScript (`.ts`) and compiled on demand by WeChat DevTools (`es6: true`, `enhance: true`) and `miniprogram-ci@2` (`useProjectConfig: true`). Because WeChat's native TS compiler uses `@babel/plugin-transform-typescript` without rewriting module extensions, relative imports inside `miniprogram/` must use explicit `.js` specifiers (never `.ts` and never bare npm specifiers since `packNpmManually: false`), and `isolatedModules` + `verbatimModuleSyntax` ensure Babel-safe type erasure.
- **Official WeChat Typings & Split Runtime/Test Type-Checking**: `miniprogram-api-typings` provides official `wx`, `App`, `Page`, `Component`, `getApp`, and `getCurrentPages` types. Runtime code under `miniprogram/**/*.ts` is strictly checked (and linted type-aware) by `tsconfig.miniprogram.json` (`target`/`lib`: `ES2020`, `types: ["miniprogram-api-typings"]`, `paths: {}`) so Node globals, unpolyfilled ES2022+ APIs, or `@miniprogram/*` test aliases cannot leak into runtime code. Workspace `tsconfig.json` additionally checks `__tests__/**/*.ts` (`@miniprogram/*` alias) and Vitest configs. Unit tests run via Vitest with V8 coverage thresholds across `miniprogram/app.ts` and `miniprogram/utils/**/*.ts` (including `miniprogram/utils/moment-card.ts`).
- **Backend HTTP API Contract**: Connects to `@pet-sitting/backend` Convex HTTP Actions (`http://127.0.0.1:3211` in DevTools `develop`, `https://site.homepet.cn` in production, overridable via `wx.getStorageSync("apiBase")`).
  - Auth: `POST /v1/auth/wechat/login` returns `{ data: { token, profile } }`; all authenticated requests send `Authorization: Bearer <token>` with single-retry silent re-login on HTTP `401`.
  - Uploads: `POST /v1/uploads` (`multipart/form-data`, field `file`) stores files in Convex File Storage and returns `{ data: { storageId, path: "storage:<storageId>", url, filename, mimeType, size } }`. Read responses return full HTTPS `ctx.storage.getUrl()` URLs (`https://api.homepet.cn/api/storage/...`). WeChat MP Console must allowlist `https://site.homepet.cn` (`request` + `uploadFile`) and `https://api.homepet.cn` (`downloadFile`, used by `miniprogram/utils/moment-card.ts` `wx.getImageInfo`).
  - Envelopes: Backend returns `{ data: T }` on success and `{ error: { code, message } }` on errors; `miniprogram/utils/api.ts` and `miniprogram/app.ts` defensively parse both nested and flat payloads.

## Commands

Run from monorepo root (or inside `apps/miniprogram` without `--workspace`):

- `npm run check:miniprogram` — fast MiniProgram-only verification loop (`lint`, `arch:check`, `typecheck`, `test`, `build`)
- `npm run build:miniprogram` (or `node scripts/validate-miniprogram.ts`) — validate `app.json` pages/`subpackages`, global & page-level `usingComponents`, `project.config.json`, UTF-8 encoding, upload extension whitelist, 1.5 MB main-package budget, WXML tag balance/`wx:key`/static `/assets/` references, WXSS `:active` ban & iOS momentum scroll, no stray `.js`/`.d.ts` files, and explicit `.js` relative TS imports
- `npm run test:miniprogram:compile` — run zero-secret offline WeChat compiler, static dependency analyzer, and built-in Code Quality Scan via pinned `miniprogram-ci` (`scripts/check-miniprogram-compile.ts`, running inside an isolated temp cwd via `withIsolatedMiniprogramCiWorkdir`)

## MiniProgram-Specific Rules & Conventions

- **Runtime guardrails** (enforced by `apps/miniprogram/eslint.config.mjs` & `scripts/validate-miniprogram.ts`):
  - Never use `eval`, `new Function`, DOM/Node globals (`window`, `document`, `process`, `Buffer`, `global`, `self`), dynamic or aliased `require`, bare npm specifiers, or non-`.js` relative import extensions inside `miniprogram/**/*.ts`.
  - Never call deprecated `wx.*` APIs (`wx.getSystemInfo*`, `wx.chooseImage`, `wx.getUserInfo`, `wx.getUserProfile`) directly; route compatibility fallbacks exclusively through `miniprogram/utils/wx-compat.ts`.
  - In `.wxss`, never use `:active` pseudo-classes (use WeChat `hover-class`, e.g. `.button-hover`, `.chip-hover`, `.drawer-trigger-hover`, `.tap-press`), and always pair `overflow: scroll` / `overflow-x|y: auto|scroll` with `-webkit-overflow-scrolling: touch`. Prettier formats `*.wxss` via the CSS parser.
  - In `.wxml`, always declare `wx:key` on `wx:for` elements and ensure static `/assets/...` `src` paths exist on disk.
- **Keep `project.private.config.json` untracked**: Personal WeChat DevTools overrides (such as `setting.urlCheck: false` for `http://127.0.0.1:3211`) belong in gitignored `project.private.config.json`, while shared `project.config.json` keeps `urlCheck: true`, `ignoreUploadUnusedFiles: true`, `checkInvalidKey: true`, `autoAudits: true`, and 2-space `editorSetting`.
- **Release & Preview pipelines**:
  - `.github/workflows/miniprogram-release.yml` (`cancel-in-progress: false`) runs full quality gates on `ubuntu-latest`, then compiles and uploads on `ubuntu-latest` (`environment: production`) reusing the cached pinned `miniprogram-ci` (`scripts/miniprogram-ci-loader.ts`) while routing only WeChat API traffic (`ci.proxy()` via `MINIPROGRAM_PROXY`) through an ephemeral SSH tunnel to the IP-whitelisted VPS `tinyproxy` egress proxy (keeping zero build load on the VPS), publishes `subPackageInfo` size budgets to `$GITHUB_STEP_SUMMARY`, and archives the versioned SourceMap zip via `ci.getDevSourceMap()`.
  - `.github/workflows/miniprogram-preview.yml` (`workflow_dispatch`) runs quality gates on `ubuntu-latest` and generates a real-device preview QR artifact on `ubuntu-latest` via `scripts/preview-miniprogram.ts` over the same SSH-tunneled VPS egress proxy using preview robots `2..10` (robot `1` is reserved for `main` releases).
- **AI Agent runtime verification (`miniprogram-dev-loop` skill)**: Read `.agents/skills/miniprogram-dev-loop/SKILL.md` for both the offline compiler loop (`npm run test:miniprogram:compile`) and optional local WeChat DevTools IDE Skills / MCP (`wechatide mcp --token <MCP_TOKEN>`, keeping personal MCP tokens strictly in user-local config and never in `.mcp.json`).

## Definition of Done

1. Run `npm run check:miniprogram` during iteration, and run root `npm run check` (zero errors, zero warnings) before reporting completion.
2. Run `npm run test:miniprogram:compile` to confirm offline WeChat compilation, dependency analysis, and Code Quality checks pass with zero stray artifacts.
