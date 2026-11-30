import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupReportsByVideo } from "../src/client/lib/admin-reports";
import { VideoDatabase } from "../src/server/db";
import type { AdminReport } from "../src/shared/types";
import { createMockSocket, createTracker, publicVideo, sendJson } from "./fixtures";

const PUBLIC = { visibility: "public", roomVerifierHash: null } as const;
const NOW = 1_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function report(overrides: Partial<AdminReport>): AdminReport {
  return {
    id: 1,
    videoId: "vid1",
    reason: "spam",
    details: "",
    contact: "",
    createdAt: NOW,
    videoVisibility: "public",
    videoTitle: "Video",
    removal: null,
    seederCount: 0,
    ...overrides,
  };
}

describe("groupReportsByVideo", () => {
  test("no reports give no videos", () => {
    expect(groupReportsByVideo([])).toEqual([]);
  });

  test("reports of one video become one entry", () => {
    const grouped = groupReportsByVideo([report({ id: 1 }), report({ id: 2 })]);
    expect(grouped.map((video) => video.reports.length)).toEqual([2]);
  });

  test("reports inside a video are newest first", () => {
    const grouped = groupReportsByVideo([
      report({ id: 1, createdAt: NOW }),
      report({ id: 2, createdAt: NOW + 5 }),
    ]);
    expect(grouped[0].reports.map((item) => item.id)).toEqual([2, 1]);
  });

  test("repeated reasons are listed once", () => {
    const grouped = groupReportsByVideo([
      report({ id: 1, reason: "spam" }),
      report({ id: 2, reason: "spam" }),
      report({ id: 3, reason: "illegal" }),
    ]);
    expect(grouped[0].reasons.toSorted()).toEqual(["illegal", "spam"]);
  });

  test("video with the newest report comes first", () => {
    const grouped = groupReportsByVideo([
      report({ id: 1, videoId: "old", createdAt: NOW }),
      report({ id: 2, videoId: "new", createdAt: NOW + 5 }),
    ]);
    expect(grouped.map((video) => video.videoId)).toEqual(["new", "old"]);
  });
});

describe("SwarmTracker.getTotals", () => {
  test("empty tracker has zero totals", () => {
    expect(createTracker({}).getTotals()).toEqual({ activeVideos: 0, seededVideos: 0, peers: 0 });
  });

  test("counts active videos, seeded videos and peers", () => {
    const tracker = createTracker({ vid1: PUBLIC, vid2: PUBLIC });
    sendJson(tracker, createMockSocket("s1", "10.0.0.1"), {
      type: "join-room",
      videoId: "vid1",
      peerId: "peer-a",
      isSeeder: true,
    });
    sendJson(tracker, createMockSocket("v1", "10.0.0.2"), {
      type: "join-room",
      videoId: "vid2",
      peerId: "peer-b",
      isSeeder: false,
    });
    expect(tracker.getTotals()).toEqual({ activeVideos: 2, seededVideos: 1, peers: 2 });
  });
});

describe("what happens to reports when a video goes", () => {
  const spam = { reason: "spam", details: "", contact: "", createdAt: NOW } as const;
  const OWNER_HASH = publicVideo().ownerTokenHash;
  const DECISION = { reason: "copyright", message: "Removed after a copyright notice." } as const;
  let db: VideoDatabase;

  function reportedVideoIds(): string[] {
    return db
      .listReports(10)
      .map((item) => item.videoId)
      .toSorted();
  }

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
    db.createVideo("a", publicVideo());
    db.createVideo("b", publicVideo());
    db.addReport({ ...spam, videoId: "a" });
    db.addReport({ ...spam, videoId: "a" });
    db.addReport({ ...spam, videoId: "b" });
  });

  test("moderator removal deletes the video", () => {
    db.removeAsModerator("a", DECISION, NOW);
    expect(db.getById("a")).toBeNull();
  });

  test("moderator removal returns the visibility of the removed video", () => {
    expect(db.removeAsModerator("a", DECISION, NOW)).toBe("public");
  });

  test("moderator removal of an unknown id returns null", () => {
    expect(db.removeAsModerator("none", DECISION, NOW)).toBeNull();
  });

  test("moderator removal keeps the reports", () => {
    db.removeAsModerator("a", DECISION, NOW);
    expect(reportedVideoIds()).toEqual(["a", "a", "b"]);
  });

  test("reports of a removed video carry the decision", () => {
    db.removeAsModerator("a", DECISION, NOW);
    const removed = db.listReports(10).find((item) => item.videoId === "a");
    expect(removed?.removal).toEqual({ ...DECISION, removedAt: NOW });
  });

  test("reports of a removed video keep its title", () => {
    db.removeAsModerator("a", DECISION, NOW);
    const removed = db.listReports(10).find((item) => item.videoId === "a");
    expect(removed?.videoTitle).toBe(publicVideo().title ?? null);
  });

  test("reports of an existing video have no decision", () => {
    expect(db.listReports(10).every((item) => item.removal === null)).toBe(true);
  });

  test("the removal record of a removed video is readable", () => {
    db.removeAsModerator("a", DECISION, NOW);
    expect(db.getRemoval("a")).toEqual({ ...DECISION, removedAt: NOW });
  });

  test("an existing video has no removal record", () => {
    expect(db.getRemoval("b")).toBeNull();
  });

  test("dismissing reports deletes only the reports of that video", () => {
    db.deleteReports("a");
    expect(reportedVideoIds()).toEqual(["b"]);
  });

  test("dismissing reports keeps the video", () => {
    db.deleteReports("a");
    expect(db.getById("a")).not.toBeNull();
  });

  test("owner delete removes the reports of that video only", () => {
    db.deleteByOwner("a", OWNER_HASH);
    expect(reportedVideoIds()).toEqual(["b"]);
  });

  test("owner delete with a wrong token keeps the reports", () => {
    db.deleteByOwner("a", "f".repeat(64));
    expect(reportedVideoIds()).toEqual(["a", "a", "b"]);
  });

  test("expiry removes the reports of expired videos", () => {
    db.markSeeded(["a"], NOW - 1);
    db.expireVideos({ seededBefore: NOW, ownerSeenBefore: 0, expiredAt: NOW });
    expect(reportedVideoIds()).toEqual(["b"]);
  });
});

describe("orphan reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "video-admin-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("reports without a video are removed when the database opens", () => {
    const path = join(dir, "orphans.sqlite");
    const first = new VideoDatabase(path);
    first.addReport({ videoId: "gone", reason: "spam", details: "", contact: "", createdAt: NOW });
    first.close();

    const reopened = new VideoDatabase(path);
    expect(reopened.getStats(NOW).reports).toBe(0);
    reopened.close();
  });

  test("reports of a video that a moderator removed survive a reopen", () => {
    const path = join(dir, "removed.sqlite");
    const first = new VideoDatabase(path);
    first.createVideo("a", publicVideo());
    first.addReport({ videoId: "a", reason: "spam", details: "", contact: "", createdAt: NOW });
    first.removeAsModerator("a", { reason: "spam", message: "Spam." }, NOW);
    first.close();

    const reopened = new VideoDatabase(path);
    expect(reopened.getStats(NOW).reports).toBe(1);
    reopened.close();
  });
});

describe("moderation templates", () => {
  let db: VideoDatabase;

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
  });

  test("a new database has no templates", () => {
    expect(db.getModerationTemplates()).toEqual({});
  });

  test("a saved template is returned under its reason", () => {
    db.saveModerationTemplate("spam", "Spam.");
    expect(db.getModerationTemplates()).toEqual({ spam: "Spam." });
  });

  test("saving again replaces the template", () => {
    db.saveModerationTemplate("spam", "Old.");
    db.saveModerationTemplate("spam", "New.");
    expect(db.getModerationTemplates()).toEqual({ spam: "New." });
  });
});

describe("VideoDatabase.getStats", () => {
  let db: VideoDatabase;

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
  });

  test("empty database has zero stats", () => {
    expect(db.getStats(NOW)).toEqual({
      videos: { public: 0, unlisted: 0, encrypted: 0 },
      totalVideoBytes: 0,
      reports: 0,
      reportsLastDay: 0,
      reportedVideos: 0,
      expiredVideos: 0,
      removedVideos: 0,
    });
  });

  test("counts videos by visibility", () => {
    db.createVideo("a", publicVideo());
    db.createVideo("b", { ...publicVideo(), visibility: "unlisted" });
    expect(db.getStats(NOW).videos).toEqual({ public: 1, unlisted: 1, encrypted: 0 });
  });

  test("sums the file size of all videos", () => {
    db.createVideo("a", publicVideo());
    db.createVideo("b", publicVideo());
    expect(db.getStats(NOW).totalVideoBytes).toBe(2 * publicVideo().fileSize);
  });

  test("reports since the cutoff count as last day, older ones do not", () => {
    db.createVideo("a", publicVideo());
    const base = { videoId: "a", reason: "spam", details: "", contact: "" } as const;
    db.addReport({ ...base, createdAt: NOW - DAY_MS - 1 });
    db.addReport({ ...base, createdAt: NOW - DAY_MS });
    expect(db.getStats(NOW - DAY_MS).reportsLastDay).toBe(1);
  });

  test("reported videos count only videos that still exist, once each", () => {
    db.createVideo("a", publicVideo());
    const base = { reason: "spam", details: "", contact: "", createdAt: NOW } as const;
    db.addReport({ ...base, videoId: "a" });
    db.addReport({ ...base, videoId: "a" });
    db.addReport({ ...base, videoId: "deleted" });
    expect(db.getStats(NOW).reportedVideos).toBe(1);
  });
});
