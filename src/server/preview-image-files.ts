import { mkdirSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { extname, join } from "node:path";
import type { BunFile } from "bun";
import { isSafeId } from "../shared/ids";
import { POSTER_DATA_URL_PREFIX, SPRITE_DATA_URL_PREFIX } from "../shared/types";

/** The hover sprite sheet of the gallery, and the single poster frame of link previews. */
export type PreviewImageKind = "sprite" | "poster";

interface PreviewImageFormat {
  extension: string;
  contentType: string;
  dataUrlPrefix: string;
}

export const PREVIEW_IMAGE_FORMATS: Readonly<Record<PreviewImageKind, PreviewImageFormat>> = {
  sprite: { extension: ".webp", contentType: "image/webp", dataUrlPrefix: SPRITE_DATA_URL_PREFIX },
  poster: { extension: ".jpg", contentType: "image/jpeg", dataUrlPrefix: POSTER_DATA_URL_PREFIX },
};

const PREVIEW_IMAGE_KINDS = Object.keys(PREVIEW_IMAGE_FORMATS) as PreviewImageKind[];
const PREVIEW_IMAGE_EXTENSIONS = new Set(
  Object.values(PREVIEW_IMAGE_FORMATS).map(({ extension }) => extension),
);

export function previewImageUrl(videoId: string, kind: PreviewImageKind): string {
  return `/api/videos/${videoId}/${kind}${PREVIEW_IMAGE_FORMATS[kind].extension}`;
}

export class PreviewImageQuotaExceededError extends Error {
  constructor() {
    super("Preview image storage quota reached");
  }
}

/**
 * Keeps the preview images of each video as `<dir>/<videoId>.<extension>`, outside SQLite.
 * Sprites and posters share one storage quota.
 */
export class PreviewImageFiles {
  private usedBytes: number;

  constructor(
    private readonly dir: string,
    private readonly quotaBytes = Number.POSITIVE_INFINITY,
  ) {
    mkdirSync(dir, { recursive: true });
    this.usedBytes = this.listImageNames().reduce((sum, name) => sum + this.sizeOf(name), 0);
  }

  /** Throws `PreviewImageQuotaExceededError` when the folder would grow over the quota. */
  async save(videoId: string, kind: PreviewImageKind, dataUrl: string): Promise<void> {
    if (!isSafeId(videoId)) throw new Error("Invalid video id");
    const base64 = dataUrl.slice(PREVIEW_IMAGE_FORMATS[kind].dataUrlPrefix.length);
    const bytes = Buffer.from(base64, "base64");
    if (this.usedBytes + bytes.byteLength > this.quotaBytes) {
      throw new PreviewImageQuotaExceededError();
    }
    await Bun.write(this.pathOf(videoId, kind), bytes);
    this.usedBytes += bytes.byteLength;
  }

  /** Returns null for an invalid id, so a request can never point outside the image folder. */
  file(videoId: string, kind: PreviewImageKind): BunFile | null {
    return isSafeId(videoId) ? Bun.file(this.pathOf(videoId, kind)) : null;
  }

  /** Deletes every preview image of the video. */
  async remove(videoId: string): Promise<void> {
    if (!isSafeId(videoId)) return;
    for (const kind of PREVIEW_IMAGE_KINDS) {
      const size = this.sizeOf(this.nameOf(videoId, kind));
      await rm(this.pathOf(videoId, kind), { force: true });
      this.usedBytes = Math.max(0, this.usedBytes - size);
    }
  }

  /** Deletes images that no video row points to. Returns how many videos it cleaned up. */
  async removeOrphans(knownVideoIds: ReadonlySet<string>): Promise<number> {
    const imageVideoIds = new Set(
      this.listImageNames().map((name) => name.slice(0, -extname(name).length)),
    );
    const orphans = [...imageVideoIds].filter((videoId) => !knownVideoIds.has(videoId));
    await Promise.all(orphans.map((videoId) => this.remove(videoId)));
    return orphans.length;
  }

  get totalBytes(): number {
    return this.usedBytes;
  }

  private listImageNames(): string[] {
    return readdirSync(this.dir).filter((name) => PREVIEW_IMAGE_EXTENSIONS.has(extname(name)));
  }

  private sizeOf(name: string): number {
    try {
      return statSync(join(this.dir, name)).size;
    } catch {
      return 0;
    }
  }

  private nameOf(videoId: string, kind: PreviewImageKind): string {
    return `${videoId}${PREVIEW_IMAGE_FORMATS[kind].extension}`;
  }

  private pathOf(videoId: string, kind: PreviewImageKind): string {
    return join(this.dir, this.nameOf(videoId, kind));
  }
}
