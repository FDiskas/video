---
name: security-hardening-decisions
description: Security review decisions and gotchas — legacy videos without piece hashes, server-built client for CSP, self-hosted fonts route, trusted proxy hops, operator env.
keywords: [security, csp, headers, fonts, fontsource, piece-hashes, legacy, x-forwarded-for, trust-proxy, operator, privacy, gdpr, dsa, admin, report, turn, relay-only, metered, hide-ip]
source: Vytenis Kuciauskas (security review 2026-11-29, findings in security-review/)
updated: 2026-11-29
---

### Rule / Fact
- Videos published before per-piece hashes (`piece_hashes IS NULL`, `hasPieceHashes: false`) keep working **without** integrity checks. New uploads must send hashes. Owner decision: the service is live, old videos stay. Their `/piece-hashes` answers 204 (404 = unknown video), so resuming their copies logs no console error.
- The live site is behind Cloudflare (proxied). Cloudflare injects an inline `window.__CF$cv$params` script (JavaScript detections / Bot Fight Mode) and the `static.cloudflareinsights.com/beacon.min.js` beacon (Web Analytics/RUM). The CSP blocks both, so the console shows CSP errors. Fix is in the Cloudflare dashboard (turn the injection off), not in the CSP: `/privacy` says the site uses no analytics.
- Production serves a client bundle built by the server (`src/server/client-bundle.ts`), not Bun's HTML import, because headers (CSP etc.) cannot be set on HTMLBundle routes. Dev (`NODE_ENV=development`) still uses the HTML import with HMR and no CSP.
- Fonts are served by `/fonts.css` + `/fonts/:file` (`src/server/fonts.ts`) from `@fontsource/*`, loaded at runtime from `main.tsx`.
- `/privacy` gets controller data from `OPERATOR_NAME` / `OPERATOR_EMAIL` via `/api/site-info`; never hard-code personal data in the repo.
- Moderation API (`/api/admin/stats|reports|videos/:id`) needs `ADMIN_TOKEN` (32+ chars; shorter = admin off) as `Authorization: Bearer`, otherwise it answers 404. UI at `/admin` (`noindex`) keeps the token in `localStorage` (`video.adminToken`) and renders alone in `App` (no gallery socket, no seed resume).
- Owner delete and expiry delete the video **and its reports** (`VideoDatabase.removeVideoAndReports`). Admin removal is different: see [[moderation-and-legal-compliance]]. DB open deletes reports whose video is neither in `videos` nor in `removed_videos`. `REPORT_TTL_DAYS` is only an upper limit; privacy text (section 9) states these rules.
- Only `PUBLIC_*` env vars reach the client bundle (`client-bundle.ts` `env`, `bunfig.toml` `[serve.static]`). Never give a secret a `PUBLIC_` name.
- The "Hide my IP" (relay only, `iceTransportPolicy: "relay"`) toggle is hidden unless `TURN_RELAY_ONLY_MODE=true`. Owner decision: the TURN provider (metered.ca) bills bandwidth, and relay only may become a paid feature later. TURN stays in `iceServers` as the NAT fallback.

### Why
- Bun's CSS bundler inlines every `url()` font as a data URL (1.27 MB CSS) — `loader: { ".woff2": "file" }` does not change it — and CSP `font-src 'self'` blocks data: fonts.
- Google Fonts sent visitor IPs to a third party (GDPR).

### How to apply
- `X-Forwarded-For` is trusted only from private peer addresses, using `TRUST_PROXY_HOPS` (default 1 for Dokploy/Traefik). Loopback counts as private, so local tests that send a spoofed header from loopback act like the proxy.
- When changing what data the app processes, update `src/client/locales/privacy.ts` and `PRIVACY_LAST_UPDATED`.
- Radix needs `style-src 'unsafe-inline'` (it injects <style>); scripts stay `'self'` only.

Related: [[dokploy-docker-runtime]], [[video-expiry-and-sprites]]
