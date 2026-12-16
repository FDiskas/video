---
name: moderation-and-legal-compliance
description: Lawyer review (GDPR/DSA) decisions — admin removal with reason + permanent tombstone, report good-faith flag, P2P consent, browser NSFW check, Traefik IP logs.
keywords: [dsa, gdpr, lawyer, moderation, removal, tombstone, removed_videos, templates, report, good-faith, nsfw, nsfwjs, tfjs, p2p-consent, seeding, traefik, access-log, crowdsec, privacy]
source: Vytenis Kuciauskas (lawyer notes in uzduotis.md, decisions 2026-11-29)
updated: 2026-12-16
---

### Rule / Fact
- **Admin removal** (`DELETE /api/admin/videos/:id` with `{reason, message}`): deletes the video, writes a permanent row in `removed_videos` (title, visibility, reason, message, date) and **keeps the reports**, which then show as "Removed" in `/admin`. `GET /api/videos/:id` answers 410 with `removal`; `/v/:id` and "My Seeds" show the message. `DELETE /api/admin/reports/:id` dismisses reports (reject, or clear a removed record). Message templates per reason: table `moderation_templates`, `GET/PUT /api/admin/templates[/:reason]`; built-in defaults are `adminTemplate*` translations.
- New video ids skip ids that exist, were removed or expired (`newVideoId`).
- No e-mails are sent. DSA receipt = the success text of the report form; decision = the message at the video link.
- Report form requires `goodFaith: true` (server returns 400 without it).
- Viewers must agree once (`localStorage video.p2pConsent`) before joining a swarm; seeding stays ON by default (owner decision: swarm health). Own seed sessions skip the prompt.
- Upload needs a consent checkbox (14+, rights, no 18+, rules) and the browser NSFW check: `sprite-safety.ts` lazy-imports `nsfw-model.ts` (tfjs-core/layers/webgl/cpu + nsfwjs MobileNetV2). The result applies **only to public** videos (owner decision 2026-12-16): `explicit` (Porn+Hentai ≥ 0.7 on any frame) or `unchecked` blocks public; unlisted and encrypted skip the check. The 18+ ban still covers every visibility in the rules text; it is enforced by reports + admin removal. Model files come from `/models/nsfw/*` (`src/server/nsfw-model.ts`, converted from the nsfwjs package on first request).
- Server-side Traefik (Dokploy) `access.log` keeps full client IP + path; Dokploy clears it about daily; CrowdSec reads it for all sites on die.lt. Owner decision: keep it and describe it in `/privacy` section 4.

### Why
- Owner rejected server-side NSFW: the server has very few resources.
- Dropping IPs from the Traefik log would break CrowdSec for every site on the host.

### How to apply
- `client-bundle.ts` needs `splitting: true` and `ignoreDCEAnnotations: true`; without the flag Bun drops tfjs backend/kernel registration ("Backend 'webgl' not found"). Main chunk grows only ~1 KB.
- Do not add `@tensorflow/tfjs-backend-wasm`: it needs CSP `'wasm-unsafe-eval'`. One console CSP error from the `long` package is expected and harmless.
- SSH to `root@die.lt` stops answering after ~4 quick connections: batch commands into one session.

Related: [[security-hardening-decisions]], [[video-expiry-and-sprites]], [[dokploy-docker-runtime]]
