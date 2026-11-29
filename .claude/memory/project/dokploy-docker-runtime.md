---
name: dokploy-docker-runtime
description: Deploy runs on Dokploy with the repo Dockerfile; runtime image needs Bun and dev deps; SQLite needs a volume at /app/data.
keywords: [deploy, dokploy, docker, dockerfile, bun, sqlite, volume, tailwind, nginx, railpack, turn]
source: Vytenis Kuciauskas
updated: 2026-11-29
---

### Rule / Fact
- The app deploys to Dokploy with build type "Dockerfile" (the `Dockerfile` in the repo root).
- The runtime image runs `bun src/server/index.ts`. It is not a static SPA: the server bundles the client (HTML imports + `bun-plugin-tailwind` from `bunfig.toml`) and `src/sw/stream-sw.ts` when it starts.
- SQLite lives at `DB_PATH=/app/data/video.sqlite`, sprite files at `/app/data/sprites/`. Dokploy must mount a persistent volume at `/app/data`.
- TURN credentials go in Dokploy runtime environment variables, never in build args or the image. Prefer `TURN_SECRET` (time-limited credentials) over static `TURN_USERNAME`/`TURN_CREDENTIAL`.
- Runtime env also needs `OPERATOR_NAME`, `OPERATOR_EMAIL` (privacy page) and `ADMIN_TOKEN` (moderation). `TRUST_PROXY_HOPS=1` is set in the Dockerfile.

### Why
- nginx static images (used in other SPA projects) cannot serve `/ws`, `/api/*`, or the SQLite-backed tracker.
- `bun-plugin-tailwind` and `tailwindcss` are devDependencies but are used at runtime. Builders that prune dev deps (Railpack, Nixpacks) would break CSS, so Dockerfile was chosen.
- `bun build --compile` was not used: the service worker is built with `Bun.build` from source at startup.

### How to apply
- Keep `node_modules` from a full `bun install` in the runtime stage.
- A bind mount must be writable by uid 1000 (`bun` user). A named volume gets the ownership from the image.
- BuildKit skips stages the final stage does not use. `bun test` runs in the `build` stage that the runtime copies from, so tests gate the deploy.
