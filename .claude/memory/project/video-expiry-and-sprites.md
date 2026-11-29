---
name: video-expiry-and-sprites
description: Videos with no seeder for 30 days are deleted (tombstone → 410); sprites are WebP files in data/sprites, not SQLite; clients auto-forget gone seeds.
keywords: [expiry, ttl, cleanup, seeder, last_seeded_at, tombstone, 410, sprite, webp, opfs, gallery, sort]
source: Vytenis Kuciauskas
updated: 2026-11-29
---

### Rule / Fact
- A video with no seeder online for `VIDEO_TTL_DAYS` (30, `src/shared/types.ts`) is deleted by `VideoExpiry.sweep` (`src/server/video-expiry.ts`), with its sprite file.
- `last_seeded_at` is updated every 5 min for rooms with a seeder. The sweep runs every hour; the first sweep runs one hour after start, so seeders can reconnect after downtime.
- An expired id gets a row in `expired_videos` (kept 365 days). `GET /api/videos/:id` answers 410 for it, 404 for an unknown id.
- Sprite images are files `<dirname(DB_PATH)>/sprites/<id>.webp` (override: `SPRITES_DIR`), served at `/api/videos/:id/sprite.webp` with an immutable cache. SQLite keeps only the layout. The upload still sends a data URL in `sprite.imageUrl`. Encrypted videos keep their sprite inside `encrypted_meta`.
- On page load the client checks every saved seed (`seed-resume.ts` → `fetchVideoStatus`). On 410 or 404 it forgets the seed (record + OPFS copy) and `RemovedSeedsNotice` tells the user. A network error never deletes anything.
- Gallery default sort is "most seeders" (`compareBySeedersThenNewest`), on the server and the client.

### Why
- The owner wants a clean system: dead videos and their files must not stay forever.
- Base64 sprites in the gallery JSON made `GET /api/videos` up to tens of MB with no browser cache.
- Deleting the OPFS copy is safe: the original file stays on the user's disk.
- Rejected for now: restoring an expired video with the same id. The seed record lacks description, duration, sprite and encrypted meta, and the owner chose auto-delete + notice.

### How to apply
- No schema migration exists (not deployed when this was added). A local dev DB from before needs `data/video.sqlite` deleted.

Related: [[dokploy-docker-runtime]]
