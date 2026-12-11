@AGENTS.md

<!-- convex-ai-start -->

This monorepo uses [Convex](https://convex.dev) as its backend (`apps/backend`).

When working on Convex code in `apps/backend/convex/`, read
`apps/backend/convex/_generated/ai/guidelines.md` for baseline Convex API
patterns, **then defer to `apps/backend/AGENTS.md` and workspace ESLint
whenever they conflict** (this repo uses Hono HTTP sub-routers in
`convex/http.ts`, trigger-wrapped `mutation`/`internalMutation` from
`./lib/functions`, mandatory `returns` validators, `createTestConvex()` from
`./test.setup`, no wall-clock reads inside domain `model.ts`, and restricted
comments).

Convex AI guidelines and project agent skills can be refreshed from the monorepo
root by running `npm run skills:update`.

<!-- convex-ai-end -->
