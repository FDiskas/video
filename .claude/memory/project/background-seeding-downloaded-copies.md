---
name: background-seeding-downloaded-copies
description: Viewers who downloaded a whole video keep seeding after leaving the watch page and after a reload (IndexedDB record + OPFS pieces)
keywords: [seeding, viewer, background, opfs, indexeddb, my-seeds, gallery, seeders, consent]
source: owner request after gallery showed 0 seeders once a viewer left the video page
updated: 2026-11-30
---

### Rule / Fact
- A viewer session that holds every piece with seeding on (`VideoSwarmSession.seedsInBackground`) is not stopped when the watch page closes. Partial downloads and sessions with the "Re-seed to swarm" switch off still end with the page.
- A finished download is saved as a `SavedSeedRecord` with `isDownloadedCopy: true` (`src/client/lib/downloaded-copy.ts`, saved from `WatchPage`). `paused` follows the seeding switch.
- `autoResumeSeeds` (`seed-resume.ts`) restarts non-paused downloaded copies from the OPFS pieces on app load, only when `hasP2pConsent()`. A copy with missing pieces is forgotten silently (no banner). They show in "My Seeds" with a badge; `forgetSeed` also deletes the OPFS pieces.
- The tracker counts seeders once per client IP, so a viewer on the uploader's network still shows as 1.

### Why
Before, leaving the page ran `leave-room`, so a video with an offline uploader showed 0 seeders even though viewers held all pieces. Owner chose both: background seeding (A) and resume after reload (B). Rejected: a separate "keep seeding" switch; the existing seeding switch is reused.

### How to apply
- Privacy text (section "What other peers can see") and the My Seeds description describe this; keep them in step with behavior.
- Not yet verified in real browsers: test finish download, go to gallery, reload, uploader offline.
- OPFS can be evicted by the browser; the resume path then forgets the record.

Related: [[p2p-streaming-design]], [[moderation-and-legal-compliance]]
