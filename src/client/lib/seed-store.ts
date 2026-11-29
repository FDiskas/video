import type { VideoVisibility } from "../../shared/types";

export interface SavedSeedRecord {
  videoId: string;
  title: string;
  visibility: VideoVisibility;
  fileSize: number;
  pieceSize: number;
  pieceCount: number;
  fingerprint: string;
  fileName: string;
  mimeType: string;
  ownerToken?: string;
  salt?: string;
  keyBase64Url?: string;
  createdAt: number;
  fileHandle?: FileSystemFileHandle;
}

const DB_NAME = "srautas-seeds-db";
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

interface HandleWithPermission extends FileSystemFileHandle {
  queryPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
}

export async function resolveFileFromHandle(handle: FileSystemFileHandle): Promise<File | null> {
  try {
    const h = handle as HandleWithPermission;
    if (h.queryPermission) {
      const status = await h.queryPermission({ mode: "read" });
      if (status !== "granted" && h.requestPermission) {
        const reqStatus = await h.requestPermission({ mode: "read" });
        if (reqStatus !== "granted") return null;
      }
    }
    return await handle.getFile();
  } catch {
    return null;
  }
}

export function supportsFileSystemPicker(): boolean {
  return typeof window !== "undefined" && "showOpenFilePicker" in window;
}

export async function pickVideoFileWithHandle(): Promise<{
  file: File;
  handle: FileSystemFileHandle;
} | null> {
  const picker = (
    window as Window & {
      showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>;
    }
  ).showOpenFilePicker;
  if (!picker) return null;

  try {
    const [handle] = await picker({
      multiple: false,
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
