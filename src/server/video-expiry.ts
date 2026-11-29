import { OWNER_TTL_DAYS, REPORT_TTL_DAYS, VIDEO_TTL_DAYS } from "../shared/types";
import type { VideoDatabase } from "./db";
import type { PreviewImageFiles } from "./preview-image-files";
import type { SwarmTracker } from "./tracker";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long the API still answers "expired" (410) instead of "not found" (404). */
const TOMBSTONE_TTL_MS = 365 * DAY_MS;

interface VideoExpiryDeps {
  db: VideoDatabase;
  tracker: SwarmTracker;
  previewImages: PreviewImageFiles;
}

export interface VideoLifetimes {
  /** A video with no seeder online for this long is deleted. */
  seederTtlMs: number;
  /** A video whose owner shows no sign of life for this long is deleted. */
  ownerTtlMs: number;
}

const DEFAULT_LIFETIMES: VideoLifetimes = {
  seederTtlMs: VIDEO_TTL_DAYS * DAY_MS,
  ownerTtlMs: OWNER_TTL_DAYS * DAY_MS,
};

/** Deletes videos that nobody seeds or whose owner left, together with their preview images. */
export class VideoExpiry {
  constructor(
    private readonly deps: VideoExpiryDeps,
    private readonly lifetimes = DEFAULT_LIFETIMES,
  ) {}

  /** Saves "seeded now" for every video that has a seeder online. */
  recordSeeders(now = Date.now()): void {
    const { db, tracker } = this.deps;
    db.markSeeded(tracker.listSeededVideoIds(), now);
  }

  /** Returns the ids of the videos it deleted. */
  async sweep(now = Date.now()): Promise<string[]> {
    const { db, tracker, previewImages } = this.deps;
    this.recordSeeders(now);

    const expired = db.expireVideos({
      seededBefore: now - this.lifetimes.seederTtlMs,
      ownerSeenBefore: now - this.lifetimes.ownerTtlMs,
      expiredAt: now,
    });
    for (const { id, visibility } of expired) tracker.broadcastVideoDeleted(id, visibility);

    await previewImages.removeOrphans(db.listVideoIds());
    db.pruneTombstones(now - TOMBSTONE_TTL_MS);
    db.pruneReports(now - REPORT_TTL_DAYS * DAY_MS);
    return expired.map(({ id }) => id);
  }
}
