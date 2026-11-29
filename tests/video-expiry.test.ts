import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";
import { VideoDatabase } from "../src/server/db";
import { validateCreateVideoPayload } from "../src/server/rate-limit";
import { SpriteFiles, spriteImageUrl } from "../src/server/sprite-files";
import { SwarmTracker, type WsConnectionData } from "../src/server/tracker";
import { VideoExpiry } from "../src/server/video-expiry";
import {
  type CreateVideoPayload,
  type PublicOrUnlistedVideo,
  SPRITE_DATA_URL_PREFIX,
  type SpriteMeta,
  VIDEO_TTL_DAYS,
  compareBySeedersThenNewest,
} from "../src/shared/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = VIDEO_TTL_DAYS * DAY_MS;
const NOW = Date.now();

const SPRITE: SpriteMeta = {
  imageUrl: `${SPRITE_DATA_URL_PREFIX}AAAA`,
  frameCount: 16,
  columns: 4,
  rows: 4,
  frameWidth: 320,
  frameHeight: 180,
  posterIndex: 2,
};

function publicPayload(sprite: SpriteMeta | null = null): CreateVideoPayload {
  return {
    visibility: "public",
    title: "Video",
    fileName: "a.mp4",
    mimeType: "video/mp4",
    sprite,
    fileSize: 1_000_000,
    pieceSize: 256 * 1024,
    pieceCount: 4,
    fingerprint: "a".repeat(64),
    ownerTokenHash: "b".repeat(64),
  };
}

function joinAsSeeder(tracker: SwarmTracker, videoId: string): void {
  const ws = {
    data: { id: "s1", gallerySubscribed: false, rooms: new Map() },
    send() {},
  } as unknown as ServerWebSocket<WsConnectionData>;
  tracker.handleMessage(
    ws,
    JSON.stringify({ type: "join-room", videoId, peerId: "peer-a", isSeeder: true }),
  );
}

describe("VideoDatabase expiry", () => {
  let db: VideoDatabase;

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
    db.createVideo("old", publicPayload());
    db.createVideo("edge", publicPayload());
    db.markSeeded(["old"], NOW - TTL_MS - 1);
    db.markSeeded(["edge"], NOW - TTL_MS);
  });

  afterEach(() => db.close());

  test("expires a video seeded before the cutoff", () => {
    expect(db.expireUnseeded(NOW - TTL_MS, NOW)).toEqual(["old"]);
  });

  test("keeps a video seeded exactly at the cutoff", () => {
    db.expireUnseeded(NOW - TTL_MS, NOW);
    expect(db.getById("edge")).not.toBeNull();
  });

  test("leaves a tombstone for an expired video", () => {
    db.expireUnseeded(NOW - TTL_MS, NOW);
    expect(db.isExpired("old")).toBe(true);
  });

  test("a video that never existed is not expired", () => {
    expect(db.isExpired("never")).toBe(false);
  });

  test("pruning removes old tombstones", () => {
    db.expireUnseeded(NOW - TTL_MS, NOW);
    db.pruneTombstones(NOW + 1);
    expect(db.isExpired("old")).toBe(false);
  });

  test("a new video counts as seeded when it is created", () => {
    db.createVideo("fresh", publicPayload());
    db.expireUnseeded(NOW - TTL_MS, NOW);
    expect(db.getById("fresh")).not.toBeNull();
  });
});

describe("VideoDatabase sprite", () => {
  test("returns the sprite file URL, not the uploaded data URL", () => {
    const db = new VideoDatabase(":memory:");
    db.createVideo("v1", publicPayload(SPRITE));
    const video = db.getById("v1") as PublicOrUnlistedVideo;
    expect(video.sprite).toEqual({ ...SPRITE, imageUrl: spriteImageUrl("v1") });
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
    tracker = new SwarmTracker();
    sprites = new SpriteFiles(dir);
    expiry = new VideoExpiry({ db, tracker, sprites });

    for (const videoId of ["idle", "seeded"]) {
      db.createVideo(videoId, publicPayload(SPRITE));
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
  test("refuses an id that could leave the sprite folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-sprites-"));
    expect(new SpriteFiles(dir).file("../video.sqlite")).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("Sprite validation", () => {
  test("rejects a sprite that is not a WebP data URL", () => {
    const result = validateCreateVideoPayload(
      publicPayload({ ...SPRITE, imageUrl: "https://example.com/a.webp" }),
    );
    expect(result.ok).toBe(false);
  });

  test("rejects a sprite with a zero-column layout", () => {
    const result = validateCreateVideoPayload(publicPayload({ ...SPRITE, columns: 0 }));
    expect(result.ok).toBe(false);
  });

  test("accepts a valid sprite", () => {
    expect(validateCreateVideoPayload(publicPayload(SPRITE)).ok).toBe(true);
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
