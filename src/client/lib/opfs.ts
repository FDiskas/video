/**
 * Disk-backed piece storage using Origin Private File System (OPFS).
 * Stores downloaded pieces as individual files under `/video-cache/<videoId>/<pieceIndex>`
 * so multi-GB videos never bloat browser RAM and viewers can immediately re-seed cached pieces.
 *
 * Falls back to a bounded in-memory LRU cache if OPFS is unavailable (e.g., restricted private mode).
 */

const ROOT_DIR = "video-cache";
const FALLBACK_MAX_BYTES = 128 * 1024 * 1024; // 128 MB fallback cap

/** Deletes every cached piece of a video, including its folder. */
export async function removeCachedPieces(videoId: string): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const cacheRoot = await root.getDirectoryHandle(ROOT_DIR);
    await cacheRoot.removeEntry(videoId, { recursive: true });
  } catch {
    // Nothing cached, or OPFS is unavailable.
  }
}

export class OpfsPieceStore {
  private readonly videoId: string;
  private dirHandle: FileSystemDirectoryHandle | null = null;
  private useMemoryFallback = false;
  private readonly memCache = new Map<number, Uint8Array>();
  private memBytes = 0;
  private cachedPieceSizes = new Map<number, number>();
  private initialized = false;

  constructor(videoId: string) {
    this.videoId = videoId;
  }

  async init(): Promise<number[]> {
    if (this.initialized) {
      return Array.from(this.cachedPieceSizes.keys());
    }
    this.initialized = true;

    try {
      if (!navigator.storage?.getDirectory) {
        this.useMemoryFallback = true;
        return [];
      }
      const root = await navigator.storage.getDirectory();
      const cacheRoot = await root.getDirectoryHandle(ROOT_DIR, { create: true });
      this.dirHandle = await cacheRoot.getDirectoryHandle(this.videoId, { create: true });

      const existing: number[] = [];
      // Iterate existing cached pieces in OPFS
      const dir = this.dirHandle as FileSystemDirectoryHandle & {
        entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
      };
      if (dir.entries) {
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === "file") {
            const idx = Number.parseInt(name, 10);
            if (Number.isInteger(idx) && idx >= 0) {
              const file = await (handle as FileSystemFileHandle).getFile();
              this.cachedPieceSizes.set(idx, file.size);
              existing.push(idx);
            }
          }
        }
      }
      return existing;
    } catch {
      this.useMemoryFallback = true;
      return [];
    }
  }

  has(pieceIndex: number): boolean {
    return this.cachedPieceSizes.has(pieceIndex);
  }

  get totalCachedBytes(): number {
    let total = 0;
    for (const size of this.cachedPieceSizes.values()) {
      total += size;
    }
    return total;
  }

  get cachedPieceCount(): number {
    return this.cachedPieceSizes.size;
  }

  async writePiece(pieceIndex: number, data: Uint8Array): Promise<void> {
    if (!this.initialized) await this.init();

    if (this.useMemoryFallback || !this.dirHandle) {
      while (this.memBytes + data.byteLength > FALLBACK_MAX_BYTES && this.memCache.size > 0) {
        const oldestKey = this.memCache.keys().next().value;
        if (oldestKey === undefined) break;
        const old = this.memCache.get(oldestKey);
        this.memCache.delete(oldestKey);
        this.cachedPieceSizes.delete(oldestKey);
        if (old) this.memBytes -= old.byteLength;
      }
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      this.memCache.set(pieceIndex, copy);
      this.memBytes += copy.byteLength;
      this.cachedPieceSizes.set(pieceIndex, copy.byteLength);
      return;
    }

    const fileHandle = await this.dirHandle.getFileHandle(String(pieceIndex), { create: true });
    const writable = await fileHandle.createWritable();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    await writable.write(copy);
    await writable.close();
    this.cachedPieceSizes.set(pieceIndex, data.byteLength);
  }

  async readPiece(pieceIndex: number): Promise<Uint8Array | null> {
    if (!this.initialized) await this.init();

    if (this.useMemoryFallback || !this.dirHandle) {
      return this.memCache.get(pieceIndex) ?? null;
    }

    try {
      const fileHandle = await this.dirHandle.getFileHandle(String(pieceIndex));
      const file = await fileHandle.getFile();
      const buf = await file.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      this.cachedPieceSizes.delete(pieceIndex);
      return null;
    }
  }

  /** Deletes one piece, for example after it failed its hash check. */
  async removePiece(pieceIndex: number): Promise<void> {
    this.cachedPieceSizes.delete(pieceIndex);
    const cached = this.memCache.get(pieceIndex);
    if (cached) {
      this.memBytes -= cached.byteLength;
      this.memCache.delete(pieceIndex);
    }
    try {
      await this.dirHandle?.removeEntry(String(pieceIndex));
    } catch {
      // Already gone.
    }
  }

  async clear(): Promise<void> {
    this.memCache.clear();
    this.memBytes = 0;
    this.cachedPieceSizes.clear();

    if (this.useMemoryFallback) return;
    try {
      const root = await navigator.storage.getDirectory();
      const cacheRoot = await root.getDirectoryHandle(ROOT_DIR, { create: false });
      await cacheRoot.removeEntry(this.videoId, { recursive: true });
      this.dirHandle = await cacheRoot.getDirectoryHandle(this.videoId, { create: true });
    } catch {
      // already cleared or unavailable
    }
  }
}
