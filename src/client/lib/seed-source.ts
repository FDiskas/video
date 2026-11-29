/**
 * Keeps a private copy of each seeded video in the Origin Private File System (OPFS),
 * on the seeder's own disk. The copy lets seeding restart after a reload or browser restart
 * without any permission prompt.
 */

const SOURCE_DIR = "seed-sources";
const QUOTA_SAFETY_MARGIN_BYTES = 256 * 1024 * 1024;

async function getSourceDir(): Promise<FileSystemDirectoryHandle | null> {
  if (!navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(SOURCE_DIR, { create: true });
  } catch {
    return null;
  }
}

async function hasRoomFor(bytes: number): Promise<boolean> {
  if (!navigator.storage?.estimate) return true;
  const { quota = 0, usage = 0 } = await navigator.storage.estimate();
  return quota - usage > bytes + QUOTA_SAFETY_MARGIN_BYTES;
}

/** Asks the browser not to evict our storage under disk pressure. Chrome decides silently. */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return;
    await navigator.storage?.persist?.();
  } catch {
    // Best effort only: the copy still works without the persistent flag.
  }
}

export async function readSourceCopy(videoId: string, expectedSize: number): Promise<File | null> {
  const dir = await getSourceDir();
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(videoId);
    const file = await handle.getFile();
    return file.size === expectedSize ? file : null;
  } catch {
    return null;
  }
}

/** Streams the file into OPFS. Returns false when there is no OPFS or not enough free space. */
export async function writeSourceCopy(videoId: string, file: File): Promise<boolean> {
  const dir = await getSourceDir();
  if (!dir || !(await hasRoomFor(file.size))) return false;

  try {
    const handle = await dir.getFileHandle(videoId, { create: true });
    const writable = await handle.createWritable();
    await file.stream().pipeTo(writable);
    return true;
  } catch (err) {
    console.warn(`[seed] ${videoId}: OPFS copy failed`, err);
    await removeSourceCopy(videoId);
    return false;
  }
}

export async function removeSourceCopy(videoId: string): Promise<void> {
  const dir = await getSourceDir();
  try {
    await dir?.removeEntry(videoId);
  } catch {
    // No copy to remove.
  }
}
