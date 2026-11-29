import { VIDEO_TTL_DAYS } from "../shared/types";
import type { VideoDatabase } from "./db";
import type { SpriteFiles } from "./sprite-files";
import type { SwarmTracker } from "./tracker";

const DAY_MS = 24 * 60 * 60 * 1000;
const VIDEO_TTL_MS = VIDEO_TTL_DAYS * DAY_MS;

/** How long the API still answers "expired" (410) instead of "not found" (404). */
const TOMBSTONE_TTL_MS = 365 * DAY_MS;

interface VideoExpiryDeps {
  db: VideoDatabase;
  tracker: SwarmTracker;
  sprites: SpriteFiles;
}

/** Deletes videos that nobody seeds anymore, together with their sprite files. */
export class VideoExpiry {
  constructor(
    private readonly deps: VideoExpiryDeps,
    private readonly ttlMs = VIDEO_TTL_MS,
  ) {}

  /** Saves "seeded now" for every video that has a seeder online. */
  recordSeeders(now = Date.now()): void {
    const { db, tracker } = this.deps;
    db.markSeeded(tracker.listSeededVideoIds(), now);
  }

  /** Returns the ids of the videos it deleted. */
  async sweep(now = Date.now()): Promise<string[]> {
    const { db, tracker, sprites } = this.deps;
    this.recordSeeders(now);

    const expiredIds = db.expireUnseeded(now - this.ttlMs, now);
    for (const videoId of expiredIds) tracker.broadcastVideoDeleted(videoId);

    await sprites.removeOrphans(db.listVideoIds());
    db.pruneTombstones(now - TOMBSTONE_TTL_MS);
    return expiredIds;
  }
}
