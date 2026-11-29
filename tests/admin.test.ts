import { beforeEach, describe, expect, test } from "bun:test";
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

  test("deleted videos come after existing ones, even with newer reports", () => {
    const grouped = groupReportsByVideo([
      report({ id: 1, videoId: "gone", createdAt: NOW + 5, videoVisibility: null }),
      report({ id: 2, videoId: "live", createdAt: NOW }),
    ]);
    expect(grouped.map((video) => video.videoId)).toEqual(["live", "gone"]);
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

describe("VideoDatabase.deleteWithReports", () => {
  const spam = { reason: "spam", details: "", contact: "", createdAt: NOW } as const;
  let db: VideoDatabase;

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
  });

  test("deletes the video and all its reports", () => {
    db.createVideo("a", publicVideo());
    db.addReport({ ...spam, videoId: "a" });
    db.addReport({ ...spam, videoId: "a" });
    expect(db.deleteWithReports("a")).toEqual({ videoDeleted: true, reportsDeleted: 2 });
  });

  test("leaves the reports of other videos", () => {
    db.createVideo("a", publicVideo());
    db.addReport({ ...spam, videoId: "a" });
    db.addReport({ ...spam, videoId: "b" });
    db.deleteWithReports("a");
    expect(db.listReports(10).map((item) => item.videoId)).toEqual(["b"]);
  });

  test("removes reports of a video that is already gone", () => {
    db.addReport({ ...spam, videoId: "gone" });
    expect(db.deleteWithReports("gone")).toEqual({ videoDeleted: false, reportsDeleted: 1 });
  });

  test("unknown id deletes nothing", () => {
    expect(db.deleteWithReports("none")).toEqual({ videoDeleted: false, reportsDeleted: 0 });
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
