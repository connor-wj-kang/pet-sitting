# Workspace Convex API Spec

`api-spec/api.ts` is the canonical standalone TypeScript API specification generated from this backend's Convex functions using `convex-helpers ts-api-spec`.

`api-spec/runtime.mjs` is the static pure-ESM runtime entry exporting `api` and `internal` from `convex/server`'s `anyApi`. Together they are exported by `@pet-sitting/backend` as `@pet-sitting/backend/api-spec`:

```json
"exports": {
  "./api-spec": {
    "types": "./api-spec/api.ts",
    "default": "./api-spec/runtime.mjs"
  }
}
```

## Regenerating

From the monorepo root (or inside `apps/backend`), run:

```bash
npm run api-spec:refresh
```

This starts an isolated ephemeral Convex CLI local backend, regenerates `convex/_generated/` and `api-spec/api.ts` without touching `.env.local` or `.convex/local/default/`, and cleans up automatically. Against an already-running `npm run dev:backend`, you can also run `npm run api-spec --workspace=@pet-sitting/backend`.

CI (`backend-integration` in `.github/workflows/ci.yml`) runs `scripts/test-local-backend.sh --check-api-spec` to fail if committed `api-spec/api.ts` ever drifts from `convex/`.

## Using from Workspace Consumers

Monorepo consumers (`@pet-sitting/web`, `@pet-sitting/admin`, `@pet-sitting/e2e`) depend directly on `"@pet-sitting/backend": "*"` and import the typed API directly with zero copying or syncing:

```ts
import { api } from "@pet-sitting/backend/api-spec";
```

Never hand-edit `api-spec/api.ts`, and never import `convex/_generated/*` from frontend or E2E workspaces.
