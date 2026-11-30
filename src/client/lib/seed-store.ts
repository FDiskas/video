import type { VideoVisibility } from "../../shared/types";

export interface SavedSeedRecord {
  videoId: string;
  title: string;
  visibility: VideoVisibility;
  fileSize: number;
  pieceSize: number;
  pieceCount: number;
  /** Missing for downloaded copies: there is no original file to compare with. */
  fingerprint?: string;
  fileName: string;
  mimeType: string;
  ownerToken?: string;
  salt?: string;
  keyBase64Url?: string;
  createdAt: number;
  fileHandle?: FileSystemFileHandle;
  /** Set when the user stops seeding by hand, so auto-resume leaves the video alone. */
  paused?: boolean;
  /** A video this browser downloaded from the swarm; its pieces live in OPFS, not in a file. */
  isDownloadedCopy?: boolean;
}

const DB_NAME = "video-seeds-db";
const STORE_NAME = "seeds";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "videoId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSeedRecord(record: SavedSeedRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getSeedRecord(videoId: string): Promise<SavedSeedRecord | null> {
  const db = await openDb();
  const result = await new Promise<SavedSeedRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(videoId);
    req.onsuccess = () => resolve((req.result as SavedSeedRecord | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function listSeedRecords(): Promise<SavedSeedRecord[]> {
  const db = await openDb();
  const list = await new Promise<SavedSeedRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result as SavedSeedRecord[]) ?? [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return list;
}

export async function removeSeedRecord(videoId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

type PermissionRequest = (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;

interface HandleWithPermission extends FileSystemFileHandle {
  queryPermission?: PermissionRequest;
  requestPermission?: PermissionRequest;
}

const READ_ONLY = { mode: "read" } as const;

async function getFileOrNull(handle: FileSystemFileHandle): Promise<File | null> {
  try {
    return await handle.getFile();
  } catch {
    return null;
  }
}

/** Reads the file only if read access is already granted. Never shows a prompt. */
export async function readHandleIfGranted(handle: FileSystemFileHandle): Promise<File | null> {
  const { queryPermission } = handle as HandleWithPermission;
  try {
    const status = queryPermission ? await queryPermission.call(handle, READ_ONLY) : "granted";
    return status === "granted" ? await getFileOrNull(handle) : null;
  } catch {
    return null;
  }
}

/** Asks for read access when needed. Must run inside a user gesture (click). */
export async function requestHandleFile(handle: FileSystemFileHandle): Promise<File | null> {
  const { requestPermission } = handle as HandleWithPermission;
  try {
    const status = requestPermission ? await requestPermission.call(handle, READ_ONLY) : "granted";
    return status === "granted" ? await getFileOrNull(handle) : null;
  } catch {
    return null;
  }
}

interface DataTransferItemWithHandle extends DataTransferItem {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
}

/**
 * Starts reading a dropped file's handle. Call it synchronously inside the drop event,
 * because the browser clears the drag data after the event ends.
 */
export function getDroppedFileHandle(transfer: DataTransfer): Promise<FileSystemFileHandle | null> {
  const item = transfer.items[0] as DataTransferItemWithHandle | undefined;
  if (!item?.getAsFileSystemHandle) return Promise.resolve(null);
  return item
    .getAsFileSystemHandle()
    .then((handle) => (handle?.kind === "file" ? (handle as FileSystemFileHandle) : null))
    .catch(() => null);
}

export interface PickedVideo {
  file: File;
  /** Present only in browsers with the File System Access API (Chrome, Edge). */
  handle?: FileSystemFileHandle;
}

type OpenFilePicker = (opts?: unknown) => Promise<FileSystemFileHandle[]>;

const VIDEO_INPUT_ACCEPT = "video/*,.mkv,.mov,.mp4,.webm";

function pickWithInput(): Promise<PickedVideo | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = VIDEO_INPUT_ACCEPT;
    input.onchange = () => {
      const file = input.files?.[0];
      resolve(file ? { file } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * Picks a video file. Uses the File System Access picker when possible, so the handle can be saved.
 * `startIn` opens the picker in the folder of a file the user picked before.
 */
export async function pickVideoFile(startIn?: FileSystemFileHandle): Promise<PickedVideo | null> {
  const picker = (window as Window & { showOpenFilePicker?: OpenFilePicker }).showOpenFilePicker;
  if (!picker) return pickWithInput();

  try {
    const [handle] = await picker({
      multiple: false,
      startIn,
      types: [
        {
          description: "Video files",
          accept: {
            "video/*": [".mp4", ".webm", ".mkv", ".mov", ".m4v", ".avi", ".ogv"],
          },
        },
      ],
    });
    if (!handle) return null;
    const file = await handle.getFile();
    return { file, handle };
  } catch {
    return null;
  }
}
