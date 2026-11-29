import { mkdirSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { BunFile } from "bun";
import { isSafeId } from "../shared/ids";
import { SPRITE_DATA_URL_PREFIX } from "../shared/types";

const SPRITE_EXTENSION = ".webp";

export function spriteImageUrl(videoId: string): string {
  return `/api/videos/${videoId}/sprite${SPRITE_EXTENSION}`;
}

export class SpriteQuotaExceededError extends Error {
  constructor() {
    super("Sprite storage quota reached");
  }
}

/** Keeps each video's WebP sprite sheet as `<dir>/<videoId>.webp`, outside SQLite. */
export class SpriteFiles {
  private usedBytes: number;

  constructor(
    private readonly dir: string,
    private readonly quotaBytes = Number.POSITIVE_INFINITY,
  ) {
    mkdirSync(dir, { recursive: true });
    this.usedBytes = this.listSpriteNames().reduce((sum, name) => sum + this.sizeOf(name), 0);
  }

  /** Throws `SpriteQuotaExceededError` when the folder would grow over the quota. */
  async save(videoId: string, dataUrl: string): Promise<void> {
    if (!isSafeId(videoId)) throw new Error("Invalid video id");
    const bytes = Buffer.from(dataUrl.slice(SPRITE_DATA_URL_PREFIX.length), "base64");
    if (this.usedBytes + bytes.byteLength > this.quotaBytes) throw new SpriteQuotaExceededError();
    await Bun.write(this.pathOf(videoId), bytes);
    this.usedBytes += bytes.byteLength;
  }

  /** Returns null for an invalid id, so a request can never point outside the sprite folder. */
  file(videoId: string): BunFile | null {
    return isSafeId(videoId) ? Bun.file(this.pathOf(videoId)) : null;
  }

  async remove(videoId: string): Promise<void> {
    if (!isSafeId(videoId)) return;
    const size = this.sizeOf(`${videoId}${SPRITE_EXTENSION}`);
    await rm(this.pathOf(videoId), { force: true });
    this.usedBytes = Math.max(0, this.usedBytes - size);
  }

  /** Deletes sprite files that no video row points to. Returns how many it deleted. */
  async removeOrphans(knownVideoIds: ReadonlySet<string>): Promise<number> {
    const orphans = this.listSpriteNames()
      .map((name) => name.slice(0, -SPRITE_EXTENSION.length))
      .filter((videoId) => !knownVideoIds.has(videoId));
    await Promise.all(orphans.map((videoId) => this.remove(videoId)));
    return orphans.length;
  }

  get totalBytes(): number {
    return this.usedBytes;
  }

  private listSpriteNames(): string[] {
    return readdirSync(this.dir).filter((name) => name.endsWith(SPRITE_EXTENSION));
  }

  private sizeOf(name: string): number {
    try {
      return statSync(join(this.dir, name)).size;
    } catch {
      return 0;
    }
  }

  private pathOf(videoId: string): string {
    return join(this.dir, `${videoId}${SPRITE_EXTENSION}`);
  }
}
