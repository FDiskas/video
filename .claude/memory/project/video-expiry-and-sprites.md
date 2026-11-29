---
name: video-expiry-and-sprites
description: Videos die after 30 days with no seeder OR 90 days without owner ping (tombstone → 410); sprites are WebP files in data/sprites; clients auto-forget gone seeds.
keywords: [expiry, ttl, cleanup, seeder, last_seeded_at, owner_seen_at, owner-ping, tombstone, 410, sprite, webp, opfs, gallery, sort]
source: Vytenis Kuciauskas
updated: 2026-11-29
---

### Rule / Fact
- `VideoExpiry.sweep` (`src/server/video-expiry.ts`) deletes a video, with its sprite file, when nobody seeded it for `VIDEO_TTL_DAYS` (30) **or** its owner sent no ping for `OWNER_TTL_DAYS` (90) (`src/shared/types.ts`). Reports older than `REPORT_TTL_DAYS` (180) are pruned in the same sweep.
- Owner ping: the owner's browser calls `POST /api/videos/:id/owner-ping` with `x-owner-token` on page load and every 12 h (`src/client/lib/owner-heartbeat.ts`) for every saved seed with an owner token.
- `last_seeded_at` is updated every 5 min for rooms with a seeder; seeders count once per client address (IPv6 /64). The sweep runs every hour; the first sweep one hour after start.
- An expired id gets a row in `expired_videos` (kept 365 days). `GET /api/videos/:id` answers 410 for it, 404 for an unknown id.
- Sprites are files `<dirname(DB_PATH)>/sprites/<id>.webp` (override `SPRITES_DIR`, quota `SPRITES_QUOTA_BYTES`), served at `/api/videos/:id/sprite.webp`. Encrypted videos keep their sprite inside `encrypted_meta`.
- On page load the client checks every saved seed; on 410/404 it forgets the seed and `RemovedSeedsNotice` tells the user. A network error never deletes anything.

### Why
- The owner wants a clean system: dead or abandoned videos must not stay forever, and fake seeder claims must not keep a video alive (security review VID-100010).
- Rejected: proof of possession for seeders — the server never holds video bytes, so it cannot check answers.
- Rejected for now: restoring an expired video with the same id.

### How to apply
- The schema migrates itself (`addColumnIfMissing` in `src/server/db.ts`). Existing rows got `owner_seen_at = upgrade time`.

Related: [[dokploy-docker-runtime]], [[security-hardening-decisions]]
