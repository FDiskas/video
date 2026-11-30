import { describe, expect, test } from "bun:test";
import {
  createDownloadedCopyRecord,
  planDownloadedCopySave,
} from "../src/client/lib/downloaded-copy";
import type { SavedSeedRecord } from "../src/client/lib/seed-store";
import type { ClearVideoMeta, VideoRecord } from "../src/shared/types";

const META: ClearVideoMeta = {
  title: "Holiday",
  description: "",
  fileName: "holiday.mp4",
  mimeType: "video/mp4",
  duration: 10,
  width: 640,
  height: 360,
  sprite: null,
};

const RECORD = {
  id: "abc",
  visibility: "public",
  fileSize: 3000,
  pieceSize: 1000,
  pieceCount: 3,
  fingerprint: "fp",
  createdAt: 1,
  seederCount: 0,
  peerCount: 0,
  hasPieceHashes: true,
  ...META,
} as VideoRecord;

function downloadedCopy(paused?: boolean): SavedSeedRecord {
  const record = createDownloadedCopyRecord({ record: RECORD, meta: META, keyBase64Url: null });
  return { ...record, paused };
}

const uploadedVideo: SavedSeedRecord = {
  videoId: "abc",
  title: "Holiday",
  visibility: "public",
  fileSize: 3000,
  pieceSize: 1000,
  pieceCount: 3,
  fingerprint: "fp",
  fileName: "holiday.mp4",
  mimeType: "video/mp4",
  ownerToken: "secret",
  createdAt: 1,
};

describe("createDownloadedCopyRecord", () => {
  test("describes the video layout and marks the record as a downloaded copy", () => {
    const record = createDownloadedCopyRecord({ record: RECORD, meta: META, keyBase64Url: null });
    expect(record).toMatchObject({
      videoId: "abc",
      title: "Holiday",
      pieceCount: 3,
      fileName: "holiday.mp4",
      isDownloadedCopy: true,
    });
  });

  test("has no fingerprint, owner token or key for a public video", () => {
    const record = createDownloadedCopyRecord({ record: RECORD, meta: META, keyBase64Url: null });
    expect(record.fingerprint).toBeUndefined();
    expect(record.ownerToken).toBeUndefined();
    expect(record.keyBase64Url).toBeUndefined();
  });

  test("keeps the key and salt of an encrypted video", () => {
    const encrypted = {
      ...RECORD,
      visibility: "encrypted",
      salt: "salt",
    } as unknown as VideoRecord;
    const record = createDownloadedCopyRecord({
      record: encrypted,
      meta: META,
      keyBase64Url: "key",
    });
    expect(record).toMatchObject({ visibility: "encrypted", salt: "salt", keyBase64Url: "key" });
  });
});

describe("planDownloadedCopySave", () => {
  const create = () => downloadedCopy();

  test("saves a finished download that is seeding", () => {
    expect(planDownloadedCopySave(null, true, create)?.paused).toBe(false);
  });

  test("does not save a finished download while seeding is off", () => {
    expect(planDownloadedCopySave(null, false, create)).toBeNull();
  });

  test("does nothing when the saved copy already matches the switch", () => {
    expect(planDownloadedCopySave(downloadedCopy(false), true, create)).toBeNull();
    expect(planDownloadedCopySave(downloadedCopy(true), false, create)).toBeNull();
  });

  test("an unset paused flag counts as not paused", () => {
    expect(planDownloadedCopySave(downloadedCopy(undefined), true, create)).toBeNull();
  });

  test("pauses the saved copy when seeding is switched off", () => {
    expect(planDownloadedCopySave(downloadedCopy(false), false, create)?.paused).toBe(true);
  });

  test("resumes the saved copy when seeding is switched on", () => {
    expect(planDownloadedCopySave(downloadedCopy(true), true, create)?.paused).toBe(false);
  });

  test("never touches the record of an uploaded video", () => {
    expect(planDownloadedCopySave(uploadedVideo, true, create)).toBeNull();
    expect(planDownloadedCopySave(uploadedVideo, false, create)).toBeNull();
  });
});
