import { type EncryptionContext, fromBase64Url, importKeyFromBase64Url } from "./crypto";
import { computeFileFingerprint } from "./fingerprint";
import { removeVideoFromOfflineCache } from "./offline-cache";
import { OpfsPieceStore, removeCachedPieces } from "./opfs";
import { hasP2pConsent } from "./p2p-consent";
import { VideoSwarmSession, swarmManager } from "./p2p-engine";
import { fetchPieceHashes } from "./piece-hashes";
import {
  readSourceCopy,
  removeSourceCopy,
  requestPersistentStorage,
  writeSourceCopy,
} from "./seed-source";
import {
  type PickedVideo,
  type SavedSeedRecord,
  listSeedRecords,
  readHandleIfGranted,
  removeSeedRecord,
  requestHandleFile,
  saveSeedRecord,
} from "./seed-store";
import { type VideoStatus, fetchVideoStatus } from "./video-status";

export type ResumeOutcome = "started" | "needs-permission" | "missing" | "fingerprint-mismatch";

const copiesInProgress = new Set<string>();

async function loadEncryption(seed: SavedSeedRecord): Promise<EncryptionContext | null> {
  if (seed.visibility !== "encrypted" || !seed.keyBase64Url || !seed.salt) return null;
  const key = await importKeyFromBase64Url(seed.keyBase64Url);
  return { key, salt: fromBase64Url(seed.salt) };
}

async function matchesSeed(seed: SavedSeedRecord, file: File): Promise<boolean> {
  return (await computeFileFingerprint(file)) === seed.fingerprint;
}

/** Attaches the file to a running viewer session, or starts a new seeding session. */
async function startSeeding(seed: SavedSeedRecord, file: File): Promise<void> {
  const encryption = await loadEncryption(seed);
  const existing = swarmManager.get(seed.videoId);
  if (existing) {
    if (encryption && !existing.isEncrypted) existing.setEncryption(encryption);
    if (!existing.isLocalSeeder) existing.attachLocalFile(file);
    return;
  }

  const session = new VideoSwarmSession({
    videoId: seed.videoId,
    fileSize: seed.fileSize,
    pieceSize: seed.pieceSize,
    pieceCount: seed.pieceCount,
    fileName: seed.fileName,
    mimeType: seed.mimeType,
    encryption,
    localFile: file,
  });
  swarmManager.register(session);
  await session.start();
}

/**
 * Starts seeding a video this browser downloaded earlier, from the pieces in OPFS.
 * A copy with missing pieces is forgotten, because nothing is left to seed.
 */
async function startDownloadedCopy(seed: SavedSeedRecord): Promise<ResumeOutcome> {
  if (swarmManager.get(seed.videoId)) return "started";

  const cachedPieces = await new OpfsPieceStore(seed.videoId).init();
  if (cachedPieces.length < seed.pieceCount) {
    await forgetSeed(seed.videoId);
    return "missing";
  }

  const encryption = await loadEncryption(seed);
  const pieceHashes = await fetchPieceHashes(seed.videoId, seed.pieceCount);
  // A watch page may have opened the same video while the cache was read.
  if (swarmManager.get(seed.videoId)) return "started";

  const session = new VideoSwarmSession({
    videoId: seed.videoId,
    fileSize: seed.fileSize,
    pieceSize: seed.pieceSize,
    pieceCount: seed.pieceCount,
    fileName: seed.fileName,
    mimeType: seed.mimeType,
    encryption,
    pieceHashes,
  });
  swarmManager.register(session);
  await session.start();
  return "started";
}

/** Copies the original into OPFS in the background, so the next reload needs no prompt. */
function keepSourceCopyInBackground(seed: SavedSeedRecord, original: File): void {
  if (copiesInProgress.has(seed.videoId)) return;
  copiesInProgress.add(seed.videoId);

  void (async () => {
    try {
      if (await readSourceCopy(seed.videoId, seed.fileSize)) return;
      await requestPersistentStorage();
      const copied = await writeSourceCopy(seed.videoId, original);
      console.info(`[seed] ${seed.videoId}: OPFS copy ${copied ? "ready" : "skipped"}`);
    } finally {
      copiesInProgress.delete(seed.videoId);
    }
  })();
}

async function startFromOriginal(seed: SavedSeedRecord, original: File): Promise<ResumeOutcome> {
  if (!(await matchesSeed(seed, original))) return "fingerprint-mismatch";
  await startSeeding(seed, original);
  keepSourceCopyInBackground(seed, original);
  return "started";
}

async function startFromSourceCopy(seed: SavedSeedRecord): Promise<boolean> {
  const copy = await readSourceCopy(seed.videoId, seed.fileSize);
  if (!copy) return false;
  if (!(await matchesSeed(seed, copy))) {
    await removeSourceCopy(seed.videoId);
    return false;
  }
  await startSeeding(seed, copy);
  return true;
}

async function markActive(seed: SavedSeedRecord): Promise<void> {
  if (seed.paused) await saveSeedRecord({ ...seed, paused: false });
}

/** Tries the OPFS copy first, then the saved file handle. Never shows a prompt. */
async function resumeSeedSilently(seed: SavedSeedRecord): Promise<ResumeOutcome> {
  if (await startFromSourceCopy(seed)) return "started";
  if (!seed.fileHandle) return "missing";

  const original = await readHandleIfGranted(seed.fileHandle);
  return original ? startFromOriginal(seed, original) : "needs-permission";
}

/** Turns an unexpected error into "missing", so the UI can offer a new file pick. */
async function reportFailureAsMissing(
  seed: SavedSeedRecord,
  resume: () => Promise<ResumeOutcome>,
): Promise<ResumeOutcome> {
  try {
    const outcome = await resume();
    if (outcome !== "started") console.warn(`[seed] ${seed.videoId}: ${outcome}`);
    return outcome;
  } catch (err) {
    console.error(`[seed] ${seed.videoId}: resume failed`, err);
    return "missing";
  }
}

/**
 * Resumes a seed from a click. The permission prompt goes first,
 * while the click still counts as a user gesture.
 */
export function resumeSeedWithPrompt(seed: SavedSeedRecord): Promise<ResumeOutcome> {
  return reportFailureAsMissing(seed, async () => {
    if (seed.isDownloadedCopy) {
      const copyOutcome = await startDownloadedCopy(seed);
      if (copyOutcome === "started") await markActive(seed);
      return copyOutcome;
    }
    const original = seed.fileHandle ? await requestHandleFile(seed.fileHandle) : null;
    const outcome = original
      ? await startFromOriginal(seed, original)
      : await resumeSeedSilently(seed);
    if (outcome === "started") await markActive(seed);
    return outcome;
  });
}

/** Resumes a seed from a file the user picked again, and remembers the new handle. */
export function resumeSeedFromPickedFile(
  seed: SavedSeedRecord,
  picked: PickedVideo,
): Promise<ResumeOutcome> {
  return reportFailureAsMissing(seed, async () => {
    const outcome = await startFromOriginal(seed, picked.file);
    if (outcome === "started") {
      await saveSeedRecord({
        ...seed,
        paused: false,
        fileHandle: picked.handle ?? seed.fileHandle,
      });
    }
    return outcome;
  });
}

/** Starts seeding a newly published video, saves it to "My Seeds" and starts the OPFS copy. */
export async function startNewSeed(seed: SavedSeedRecord, original: File): Promise<void> {
  await startSeeding(seed, original);
  await saveSeedRecord(seed);
  keepSourceCopyInBackground(seed, original);
}

export interface RemovedSeed {
  videoId: string;
  title: string;
  status: Extract<VideoStatus, { kind: "expired" | "removed" | "missing" }>;
}

function isGone(status: VideoStatus): status is RemovedSeed["status"] {
  return status.kind === "expired" || status.kind === "removed" || status.kind === "missing";
}

export interface AutoResumeResult {
  /** Seeds that need a click (permission prompt or a new file pick). */
  needsUser: SavedSeedRecord[];
  /** Seeds deleted on this device because the server no longer has their video. */
  removed: RemovedSeed[];
}

let autoResumeRun: Promise<AutoResumeResult> | null = null;

/** Restarts every saved seed that the user did not pause. Runs once per page load. */
export function autoResumeSeedsOnce(): Promise<AutoResumeResult> {
  autoResumeRun ??= autoResumeSeeds();
  return autoResumeRun;
}

/** Forgets the seeds whose video the server deleted. Returns the seeds that are still valid. */
async function removeGoneSeeds(
  seeds: SavedSeedRecord[],
): Promise<{ kept: SavedSeedRecord[]; removed: RemovedSeed[] }> {
  const statuses = await Promise.all(seeds.map((seed) => fetchVideoStatus(seed.videoId)));
  const kept: SavedSeedRecord[] = [];
  const removed: RemovedSeed[] = [];

  for (const [index, seed] of seeds.entries()) {
    const status = statuses[index];
    if (isGone(status)) {
      await forgetSeed(seed.videoId);
      removed.push({ videoId: seed.videoId, title: seed.title, status });
    } else {
      kept.push(seed);
    }
  }
  return { kept, removed };
}

async function autoResumeSeeds(): Promise<AutoResumeResult> {
  const { kept, removed } = await removeGoneSeeds(await listSeedRecords());
  const needsUser: SavedSeedRecord[] = [];

  for (const seed of kept) {
    if (seed.paused) continue;
    if (seed.isDownloadedCopy) {
      if (hasP2pConsent()) await reportFailureAsMissing(seed, () => startDownloadedCopy(seed));
      continue;
    }
    if (swarmManager.get(seed.videoId)?.isLocalSeeder) continue;
    const outcome = await reportFailureAsMissing(seed, () => resumeSeedSilently(seed));
    if (outcome !== "started") needsUser.push(seed);
  }
  return { needsUser, removed };
}

export async function pauseSeed(seed: SavedSeedRecord): Promise<void> {
  swarmManager.stop(seed.videoId);
  await saveSeedRecord({ ...seed, paused: true });
}

/**
 * Stops seeding and deletes the saved record, the OPFS source copy, the cached pieces and
 * the offline copy of the video record.
 */
export async function forgetSeed(videoId: string): Promise<void> {
  swarmManager.stop(videoId);
  await removeSeedRecord(videoId);
  await removeSourceCopy(videoId);
  await removeCachedPieces(videoId);
  await removeVideoFromOfflineCache(videoId);
}
