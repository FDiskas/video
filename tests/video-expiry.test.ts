import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VideoDatabase } from "../src/server/db";
import { SpriteFiles, SpriteQuotaExceededError, spriteImageUrl } from "../src/server/sprite-files";
import type { SwarmTracker } from "../src/server/tracker";
import { VideoExpiry } from "../src/server/video-expiry";
import {
  OWNER_TTL_DAYS,
  type PublicOrUnlistedVideo,
  VIDEO_TTL_DAYS,
  compareBySeedersThenNewest,
} from "../src/shared/types";
import { SPRITE, createMockSocket, createTracker, publicVideo, sendJson } from "./fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = VIDEO_TTL_DAYS * DAY_MS;
const OWNER_TTL_MS = OWNER_TTL_DAYS * DAY_MS;
const NOW = Date.now();
const FAR_FUTURE_OWNER_CUTOFF = 0;

function cutoffs(seededBefore: number, ownerSeenBefore = FAR_FUTURE_OWNER_CUTOFF) {
  return { seededBefore, ownerSeenBefore, expiredAt: NOW };
}

function joinAsSeeder(tracker: SwarmTracker, videoId: string): void {
  sendJson(tracker, createMockSocket("s1"), {
    type: "join-room",
    videoId,
    peerId: "peer-a",
    isSeeder: true,
  });
}

describe("VideoDatabase expiry", () => {
  let db: VideoDatabase;

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
    db.createVideo("old", publicVideo());
    db.createVideo("edge", publicVideo());
    db.markSeeded(["old"], NOW - TTL_MS - 1);
    db.markSeeded(["edge"], NOW - TTL_MS);
  });

  afterEach(() => db.close());

  test("expires a video seeded before the cutoff", () => {
    expect(db.expireVideos(cutoffs(NOW - TTL_MS))).toEqual([{ id: "old", visibility: "public" }]);
  });

  test("keeps a video seeded exactly at the cutoff", () => {
    db.expireVideos(cutoffs(NOW - TTL_MS));
    expect(db.getById("edge")).not.toBeNull();
  });

  test("leaves a tombstone for an expired video", () => {
    db.expireVideos(cutoffs(NOW - TTL_MS));
    expect(db.isExpired("old")).toBe(true);
  });

  test("a video that never existed is not expired", () => {
    expect(db.isExpired("never")).toBe(false);
  });

  test("pruning removes old tombstones", () => {
    db.expireVideos(cutoffs(NOW - TTL_MS));
    db.pruneTombstones(NOW + 1);
    expect(db.isExpired("old")).toBe(false);
  });

  test("a new video counts as seeded when it is created", () => {
    db.createVideo("fresh", publicVideo());
    db.expireVideos(cutoffs(NOW - TTL_MS));
    expect(db.getById("fresh")).not.toBeNull();
  });

  test("expires a seeded video whose owner was not seen before the owner cutoff", () => {
    db.createVideo("orphan", publicVideo());
    const expired = db.expireVideos(cutoffs(NOW - TTL_MS, NOW + DAY_MS)).map(({ id }) => id);
    expect(expired).toContain("orphan");
  });

  test("an owner ping with the right token keeps the video", () => {
    db.createVideo("owned", publicVideo());
    db.touchOwner("owned", "b".repeat(64), NOW + 2 * DAY_MS);
    const expired = db.expireVideos(cutoffs(NOW - TTL_MS, NOW + DAY_MS)).map(({ id }) => id);
    expect(expired).not.toContain("owned");
  });

  test("an owner ping with a wrong token is refused", () => {
    db.createVideo("owned", publicVideo());
    expect(db.touchOwner("owned", "f".repeat(64), NOW)).toBe(false);
  });
});

describe("VideoDatabase sprite and piece hashes", () => {
  test("returns the sprite file URL, not the uploaded data URL", () => {
    const db = new VideoDatabase(":memory:");
    db.createVideo("v1", publicVideo(SPRITE));
    const video = db.getById("v1") as PublicOrUnlistedVideo;
    expect(video.sprite).toEqual({ ...SPRITE, imageUrl: spriteImageUrl("v1") });
    db.close();
  });

  test("stores piece hashes and reports that the video has them", () => {
    const db = new VideoDatabase(":memory:");
    db.createVideo("v1", publicVideo());
    expect(db.getById("v1")?.hasPieceHashes).toBe(true);
    db.close();
  });
});

describe("VideoExpiry sweep", () => {
  let dir: string;
  let db: VideoDatabase;
  let tracker: SwarmTracker;
  let sprites: SpriteFiles;
  let expiry: VideoExpiry;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "video-sprites-"));
    db = new VideoDatabase(":memory:");
    tracker = createTracker({
      idle: { visibility: "public", roomVerifierHash: null },
      seeded: { visibility: "public", roomVerifierHash: null },
    });
    sprites = new SpriteFiles(dir);
    expiry = new VideoExpiry({ db, tracker, sprites });

    for (const videoId of ["idle", "seeded"]) {
      db.createVideo(videoId, publicVideo(SPRITE));
      await sprites.save(videoId, SPRITE.imageUrl);
    }
    db.markSeeded(["idle", "seeded"], NOW - TTL_MS - 1);
    joinAsSeeder(tracker, "seeded");
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("deletes only the video with no seeder online", async () => {
    expect(await expiry.sweep(NOW)).toEqual(["idle"]);
  });

  test("deletes a seeded video once its owner is gone too long", async () => {
    expect(await expiry.sweep(NOW + OWNER_TTL_MS + DAY_MS)).toContain("seeded");
  });

  test("deletes the sprite file of an expired video", async () => {
    await expiry.sweep(NOW);
    expect(existsSync(join(dir, "idle.webp"))).toBe(false);
  });

  test("keeps the sprite file of a seeded video", async () => {
    await expiry.sweep(NOW);
    expect(existsSync(join(dir, "seeded.webp"))).toBe(true);
  });

  test("deletes sprite files with no video row", async () => {
    writeFileSync(join(dir, "orphan.webp"), "x");
    await expiry.sweep(NOW);
    expect(existsSync(join(dir, "orphan.webp"))).toBe(false);
  });
});

describe("SpriteFiles", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "video-sprites-"));
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("refuses an id that could leave the sprite folder", () => {
    expect(new SpriteFiles(dir).file("../video.sqlite")).toBeNull();
  });

  test("refuses a sprite that would pass the storage quota", async () => {
    const sprites = new SpriteFiles(dir, 4);
    await expect(sprites.save("v1", SPRITE.imageUrl)).rejects.toBeInstanceOf(
      SpriteQuotaExceededError,
    );
  });

  test("counts the bytes of saved sprites", async () => {
    const sprites = new SpriteFiles(dir);
    await sprites.save("v1", SPRITE.imageUrl);
    expect(sprites.totalBytes).toBe(16);
  });
});

describe("compareBySeedersThenNewest", () => {
  test("puts more seeders first", () => {
    const busy = { seederCount: 3, createdAt: 1 };
    const quiet = { seederCount: 0, createdAt: 2 };
    expect([quiet, busy].sort(compareBySeedersThenNewest)).toEqual([busy, quiet]);
  });

  test("puts the newer video first on a tie", () => {
    const older = { seederCount: 1, createdAt: 1 };
    const newer = { seederCount: 1, createdAt: 2 };
    expect([older, newer].sort(compareBySeedersThenNewest)).toEqual([newer, older]);
  });
});
