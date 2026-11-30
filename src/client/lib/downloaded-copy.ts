import type { ClearVideoMeta, VideoRecord } from "../../shared/types";
import type { SavedSeedRecord } from "./seed-store";

/** The video as the viewer knows it: server record, decrypted metadata and the key, if any. */
export interface DownloadedVideo {
  record: VideoRecord;
  meta: ClearVideoMeta;
  keyBase64Url: string | null;
}

/** Describes a finished download, so the next visit can seed it from the OPFS cache. */
export function createDownloadedCopyRecord({
  record,
  meta,
  keyBase64Url,
}: DownloadedVideo): SavedSeedRecord {
  return {
    videoId: record.id,
    title: meta.title,
    visibility: record.visibility,
    fileSize: record.fileSize,
    pieceSize: record.pieceSize,
    pieceCount: record.pieceCount,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    salt: record.visibility === "encrypted" ? record.salt : undefined,
    keyBase64Url: keyBase64Url ?? undefined,
    createdAt: Date.now(),
    isDownloadedCopy: true,
  };
}

/**
 * Decides what to store after a download finished: the record to save, or null when the stored
 * state already matches the seeding switch. Records of uploaded videos are never touched.
 */
export function planDownloadedCopySave(
  saved: SavedSeedRecord | null,
  seedingEnabled: boolean,
  createRecord: () => SavedSeedRecord,
): SavedSeedRecord | null {
  if (saved && !saved.isDownloadedCopy) return null;
  const paused = !seedingEnabled;
  if (!saved) return paused ? null : { ...createRecord(), paused };
  return Boolean(saved.paused) === paused ? null : { ...saved, paused };
}
