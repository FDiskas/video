import { type CreateVideoPayload, SPRITE_DATA_URL_PREFIX, type SpriteMeta } from "../shared/types";

const MAX_SPRITE_BYTES = 450 * 1024; // ~450 KB base64 ceiling (~330 KB WebP)
const MAX_SPRITE_FRAMES = 32;
const MAX_ENCRYPTED_META_BYTES = 600 * 1024;
const MAX_TITLE_LEN = 140;
const MAX_DESC_LEN = 2000;

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

function isPositiveInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function validateSprite(sprite: SpriteMeta | null | undefined): string | null {
  if (!sprite) return null;
  if (typeof sprite.imageUrl !== "string" || !sprite.imageUrl.startsWith(SPRITE_DATA_URL_PREFIX)) {
    return "Sprite must be a WebP data URL";
  }
  if (sprite.imageUrl.length > MAX_SPRITE_BYTES) {
    return "Animated thumbnail exceeds maximum allowed size (450 KB)";
  }
  if (!isPositiveInteger(sprite.frameCount) || sprite.frameCount > MAX_SPRITE_FRAMES) {
    return "Invalid sprite frame count";
  }
  const { columns, rows, frameWidth, frameHeight } = sprite;
  if (![columns, rows, frameWidth, frameHeight].every(isPositiveInteger)) {
    return "Invalid sprite layout";
  }
  return null;
}

export function validateCreateVideoPayload(body: unknown):
  | {
      ok: true;
      payload: CreateVideoPayload;
    }
  | {
      ok: false;
      error: string;
    } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid JSON body" };
  }

  const p = body as Partial<CreateVideoPayload>;
  if (p.visibility !== "public" && p.visibility !== "unlisted" && p.visibility !== "encrypted") {
    return { ok: false, error: "Invalid visibility mode" };
  }

  if (typeof p.fileSize !== "number" || !Number.isFinite(p.fileSize) || p.fileSize <= 0) {
    return { ok: false, error: "Invalid fileSize" };
  }
  if (
    typeof p.pieceSize !== "number" ||
    !Number.isInteger(p.pieceSize) ||
    p.pieceSize < 64 * 1024 ||
    p.pieceSize > 8 * 1024 * 1024
  ) {
    return { ok: false, error: "Invalid pieceSize" };
  }
  if (typeof p.pieceCount !== "number" || !Number.isInteger(p.pieceCount) || p.pieceCount < 1) {
    return { ok: false, error: "Invalid pieceCount" };
  }
  if (
    typeof p.fingerprint !== "string" ||
    p.fingerprint.length < 16 ||
    p.fingerprint.length > 128
  ) {
    return { ok: false, error: "Invalid fingerprint" };
  }
  if (
    typeof p.ownerTokenHash !== "string" ||
    p.ownerTokenHash.length < 32 ||
    p.ownerTokenHash.length > 128
  ) {
    return { ok: false, error: "Invalid ownerTokenHash" };
  }

  if (p.visibility === "encrypted") {
    if (typeof p.salt !== "string" || p.salt.length < 12 || p.salt.length > 128) {
      return { ok: false, error: "Missing encryption salt" };
    }
    if (
      typeof p.encryptedMeta !== "string" ||
      p.encryptedMeta.length === 0 ||
      p.encryptedMeta.length > MAX_ENCRYPTED_META_BYTES
    ) {
      return { ok: false, error: "Invalid encrypted metadata payload" };
    }
    if (
      typeof p.encryptedMetaIv !== "string" ||
      p.encryptedMetaIv.length < 12 ||
      p.encryptedMetaIv.length > 64
    ) {
      return { ok: false, error: "Missing encrypted metadata IV" };
    }
  } else {
    if (
      typeof p.title !== "string" ||
      p.title.trim().length === 0 ||
      p.title.length > MAX_TITLE_LEN
    ) {
      return { ok: false, error: "Title is required and must be <= 140 characters" };
    }
    if (
      p.description &&
      (typeof p.description !== "string" || p.description.length > MAX_DESC_LEN)
    ) {
      return { ok: false, error: "Description must be <= 2000 characters" };
    }
    const spriteErr = validateSprite(p.sprite);
    if (spriteErr) {
      return { ok: false, error: spriteErr };
    }
  }

  return {
    ok: true,
    payload: {
      visibility: p.visibility,
      fileSize: Math.floor(p.fileSize),
      pieceSize: p.pieceSize,
      pieceCount: p.pieceCount,
      fingerprint: p.fingerprint,
      ownerTokenHash: p.ownerTokenHash,
      title: p.title?.trim(),
      description: p.description?.trim() ?? "",
      fileName: p.fileName?.slice(0, 260) ?? "video.mp4",
      mimeType: p.mimeType?.slice(0, 100) ?? "video/mp4",
      duration: typeof p.duration === "number" && Number.isFinite(p.duration) ? p.duration : 0,
      width: typeof p.width === "number" && Number.isFinite(p.width) ? Math.floor(p.width) : 0,
      height: typeof p.height === "number" && Number.isFinite(p.height) ? Math.floor(p.height) : 0,
      sprite: p.sprite ?? null,
      salt: p.salt,
      encryptedMeta: p.encryptedMeta,
      encryptedMetaIv: p.encryptedMetaIv,
    },
  };
}
