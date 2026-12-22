---
name: miniprogram-dev-loop
description: >
  Verify WeChat MiniProgram changes in apps/miniprogram through both the
  offline WeChat compiler/quality harness (runs anywhere, zero secrets) and
  WeChat DevTools IDE Skills / MCP (`wechatide`) for live simulator
  verification, screenshots, console diagnostics, and real-device preview.
  Use whenever editing code, templates, styles, or configs under
  apps/miniprogram/.
---

# miniprogram-dev-loop

The edit/verify rhythm for `@pet-sitting/miniprogram` — confirm that changes
not only pass TypeScript and Vitest, but also compile cleanly through WeChat's
real compiler (`SummerCompiler`), satisfy WeChat Code Quality & Audits rules,
and behave correctly in the simulator.

## Two Verification Views

1. **Offline Harness (always required — runs anywhere, including Linux CI, zero secrets):**
   - `npm run lint --workspace=@pet-sitting/miniprogram` — type-aware ESLint + MiniProgram runtime AST guardrails.
   - `npm run typecheck --workspace=@pet-sitting/miniprogram` — strict runtime `tsconfig.miniprogram.json` (`ES2020`, `miniprogram-api-typings` only) + test `tsconfig.json`.
   - `npm run test:coverage --workspace=@pet-sitting/miniprogram` — Vitest + V8 coverage (`app.ts` & `utils/**/*.ts`) + validator/compile/release script tests.
   - `npm run build:miniprogram` — fast static bundle validator (`scripts/validate-miniprogram.ts`).
   - `npm run test:miniprogram:compile` — offline WeChat `SummerCompiler` (`getCompiledResult`), dependency analysis (`analyseCode`), reachability check, and built-in Code Quality Scan (`checkCodeQuality`) via pinned `miniprogram-ci`.

2. **Live DevTools Simulator (`wechatide` CLI / MCP — local macOS/Windows when installed):**
   - Requires **WeChat DevTools Nightly Electron Build `>= 2.02.2607032`** with Service Port enabled (*Settings → Security*) and an active WeChat login.
   - For local `http://127.0.0.1:3211` backend calls in DevTools `develop`, place `{ "setting": { "urlCheck": false } }` in gitignored `apps/miniprogram/miniprogram/project.private.config.json` (never flip `urlCheck` in committed `project.config.json`).
   - **MCP Token rule:** When configuring `wechatide mcp`, copy the full config from *Settings → Security* including `--token <MCP_TOKEN>`. Keep personal tokens strictly in user-local MCP config — never commit `<MCP_TOKEN>` to `.mcp.json`, and do not confuse the MCP Token with the CLI access token.

## Preflight (Live Simulator Loop)

Run once per session before invoking simulator tools:

1. Read `apps/miniprogram/miniprogram/project.config.json` and confirm `appid` is non-empty and not `"touristappid"`.
2. Check DevTools login and skill version alignment (read `<skillVersion>` from your exported `miniprogram-dev-skill/skill.yaml`, never hardcode):
   ```bash
   wechatide -c <clientName> -t check_devtools_status --skill-version <skillVersion>
   ```
   - If `openid` is missing, trigger `wechatide -c <clientName> -t scan_login`, pause for the user to scan, then re-run `check_devtools_status`.
   - If a `warning` reports a skill version mismatch, ask the user to re-export DevTools Skills before proceeding.
3. Open the self-contained MiniProgram root (never the workspace root):
   ```bash
   wechatide -c <clientName> -t project_open_window --project <abs-path>/apps/miniprogram/miniprogram
   ```

## Edit / Verify Loop

After editing files under `apps/miniprogram/miniprogram/`:

1. **Static + Real Compiler Check (mandatory):**
   ```bash
   npm run build:miniprogram
   npm run lint --workspace=@pet-sitting/miniprogram
   npm run typecheck --workspace=@pet-sitting/miniprogram
   npm run test:coverage --workspace=@pet-sitting/miniprogram
   npm run test:miniprogram:compile
   ```
2. **Live Simulator Check (when `wechatide` is available):**
   - **Compile check first:** Use the DevTools `compiler` scene to validate edited files. Never treat `simulator_refresh` success alone as proof of compilation.
   - **Navigate & inspect:**
     ```bash
     wechatide -c <clientName> -t simulator_open_page --project <abs-path>/apps/miniprogram/miniprogram --page pages/owner/home/index
     wechatide -c <clientName> -t automation_viewport_action --project <abs-path>/apps/miniprogram/miniprogram --action screenshot --path /tmp/mp-check.png
     wechatide -c <clientName> -t get_app_console_content --project <abs-path>/apps/miniprogram/miniprogram --command "grep -iE 'error|warn'"
     ```
   - **Auto-preview on phone or PC WeChat (only when requested):**
     ```bash
     wechatide -c <clientName> -t auto_preview --project <abs-path>/apps/miniprogram/miniprogram
     ```
   - Always consult `miniprogram-tools/references/tools.yaml` for exact `inputSchema` flags instead of inventing tool names or arguments.
   - Pause and wait for user approval whenever DevTools opens an authorization, confirmation, or publish dialog.

## Guardrails Checklist (WeChat Runtime & Audits)

- **TypeScript runtime (`miniprogram/**/*.ts`):**
  - Explicit relative `.js` import specifiers only (no `.ts`, no bare npm specifiers, no `@miniprogram/*` alias).
  - No `eval`, `new Function`, dynamic/aliased `require`, or DOM/Node globals (`window`, `document`, `process`, `Buffer`, `global`, `self`).
  - Stick to `ES2020` built-ins; route deprecated `wx.*` fallbacks (`wx.getSystemInfo*`, `wx.chooseImage`) exclusively through `miniprogram/utils/wx-compat.ts`.
  - Keep `miniprogram/` free of `.js`, `.d.ts`, `node_modules`, non-UTF-8 files, and non-whitelisted asset extensions.
- **WXML (`*.wxml`):**
  - Every `wx:for` element must declare `wx:key`.
  - Every static `/assets/...` `src` must exist on disk.
  - Use `hover-class` (`.button-hover`, `.chip-hover`, `.drawer-trigger-hover`, `.tap-press`, `.v2-*-hv`) on interactive views, and ALWAYS pair `<view hover-class>` with numeric `hover-start-time="{{20}}"` (`{{10}}` on fixed chrome, `<= 30`) and `hover-stay-time="{{70}}"` (`1..100`) — `<view>` defaults to `50ms`/`400ms` (unlike `<button>`'s `20ms`/`70ms`), which causes delayed color/size snap-back after release. Use `'none'` (never `''`) when conditionally disabling `hover-class`.
- **WXSS (`*.wxss`):**
  - Never use CSS `:active` pseudo-classes (WeChat Audits accessibility rule).
  - Never transition `background-color` or `border-color` from an omitted or `transparent` base under Skyline (non-premultiplied interpolation through `rgba(0, 0, 0, 0)` flashes dark grey on press-in/release; use instant `hover-class` background highlights on rows or declare an explicit opaque base color).
  - Always pair `overflow: scroll` / `overflow-x|y: auto|scroll` with `-webkit-overflow-scrolling: touch`.
  - Formatted by Prettier (`parser: "css"`).
- **Bundle Budget:**
  - Keep raw and compiled main package (`__APP__`) under `1.5 MB` (WeChat `PACKAGE_SIZE_LIMIT`, leaving headroom below the `2.0 MB` upload wall). Remove unused assets promptly and watch `IMAGE_AND_AUDIO_LIMIT` (`200 KB` advisory).

## Release, Preview QR & CloudTesting Reference

- **On-demand Preview QR (any branch):** Dispatch `.github/workflows/miniprogram-preview.yml` (uses CI robots `2..10`, leaving robot `1` for `main`, and uploads a downloadable QR image artifact).
- **Production Experience Upload:** `.github/workflows/miniprogram-release.yml` runs full quality gates + offline compiler check on `ubuntu-latest`, then compiles and uploads on `ubuntu-latest` (`scripts/upload-miniprogram.ts`) routing only WeChat API traffic (`MINIPROGRAM_PROXY` -> `ci.proxy()`) through an ephemeral SSH tunnel to the IP-whitelisted VPS `tinyproxy` egress proxy, prints `subPackageInfo` budget status to `$GITHUB_STEP_SUMMARY`, and archives the versioned SourceMap zip via `ci.getDevSourceMap()` (retained 90 days for production crash de-obfuscation).
- **Real-Device CloudTesting (`minitest`):** Every MiniProgram includes 150 free real-device minutes/week. Preview builds from robots `1..10` and archived SourceMap zips can be submitted to `https://minitest.weixin.qq.com/thirdapi/source_map` and `/thirdapi/union_plan` for real Android/iOS Quality Inspection.
