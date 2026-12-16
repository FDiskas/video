---
name: pwa-offline-and-updates
description: How the PWA offline shell and the after-deploy Service Worker update work (build id, precache, banner), and the owner decisions behind them.
keywords: [pwa, offline, service-worker, sw, update, deploy, build-id, precache, cache-storage, manifest, banner, reload]
source: Vytenis Kuciauskas (decisions 2026-12-16)
updated: 2026-12-16
---

### Rule / Fact
- **IMPORTANT (owner):** after every deploy all Service Workers must update automatically.
- The server computes a build id (`src/server/app-shell.ts`: client bundle hash + font stylesheet + manifest) and puts `AppShellBuild` into `/sw.js` with `define: { APP_SHELL_BUILD }`. Any client change = new `/sw.js` bytes = browsers install it; the worker `skipWaiting`s and `clients.claim`s.
- The page has `<meta name="app-build">` (injected in prod). On `controllerchange` the page asks the worker `get-build`; another id = `UpdateBanner`. **Owner decision:** the page reloads only when the user clicks (a reload stops uploads, restarts playback, and owner seeding from a file handle may need a new permission click).
- Pages check for updates every 30 min, on tab visible and on `online` (`src/client/lib/app-update.ts`); registration uses `updateViaCache: "none"`.
- Offline (`src/sw/offline-cache.ts`, prod only; dev worker caches nothing): `/`, `/privacy`, `/v/:id` navigations get the cached shell (cache-first). Startup files + latin/latin-ext fonts are precached; the lazy tfjs chunk (`kind: "chunk"`) is cached on first use. `/api/videos`, `/api/site-info`, `/api/videos/:id` are network-first (4 s) with cache fallback. Images and piece hashes are cache-first.
- **Owner decision:** local copies (My Seeds, OPFS) must play offline. Unlisted/encrypted records (server sends `no-store`) are cached only when the video is saved in IndexedDB; public records always. 404/410 and `forgetSeed` delete the cached copies.

### Why
- Hashed assets are immutable, so install copies them from older caches instead of downloading again.
- Install checks that `/` holds the same build id; a deploy during install would mix builds. A failed install deletes the partial shell, so streaming still works.

### How to apply
- First controller of an uncontrolled page (first visit, hard reload) is not an update: the banner logic skips it.
- Tabs opened before this feature have no banner code; they get the new version on their next reload.
- Cloudflare (Browser Cache TTL) rewrites `/sw.js` `Cache-Control: no-cache` to `max-age=14400`. Harmless for update checks (`updateViaCache: "none"`), but keep `/sw.js` out of any Cloudflare "cache everything" rule.
- Verified 2026-12-16 in headless Edge: offline reload with the server stopped, banner after a changed build, old shell cache deleted after the click.

Related: [[p2p-streaming-design]], [[dokploy-docker-runtime]], [[security-hardening-decisions]]
