import { mkdirSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { BunFile } from "bun";
import { SPRITE_DATA_URL_PREFIX } from "../shared/types";

const SPRITE_EXTENSION = ".webp";
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function isValidVideoId(videoId: string): boolean {
  return VIDEO_ID_PATTERN.test(videoId);
}

export function spriteImageUrl(videoId: string): string {
  return `/api/videos/${videoId}/sprite${SPRITE_EXTENSION}`;
}

/** Keeps each video's WebP sprite sheet as `<dir>/<videoId>.webp`, outside SQLite. */
export class SpriteFiles {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  async save(videoId: string, dataUrl: string): Promise<void> {
    const base64 = dataUrl.slice(SPRITE_DATA_URL_PREFIX.length);
    await Bun.write(this.pathOf(videoId), Buffer.from(base64, "base64"));
  }

  /** Returns null for an invalid id, so a request can never point outside the sprite folder. */
  file(videoId: string): BunFile | null {
    return isValidVideoId(videoId) ? Bun.file(this.pathOf(videoId)) : null;
  }

  async remove(videoId: string): Promise<void> {
    if (isValidVideoId(videoId)) await rm(this.pathOf(videoId), { force: true });
  }

  /** Deletes sprite files that no video row points to. Returns how many it deleted. */
  async removeOrphans(knownVideoIds: ReadonlySet<string>): Promise<number> {
    const orphans = readdirSync(this.dir)
      .filter((name) => name.endsWith(SPRITE_EXTENSION))
      .map((name) => name.slice(0, -SPRITE_EXTENSION.length))
      .filter((videoId) => !knownVideoIds.has(videoId));
    await Promise.all(orphans.map((videoId) => this.remove(videoId)));
    return orphans.length;
  }

  private pathOf(videoId: string): string {
    return join(this.dir, `${videoId}${SPRITE_EXTENSION}`);
  }
}
