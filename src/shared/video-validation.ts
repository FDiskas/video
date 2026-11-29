import { toSafeMimeType } from "./media";
import {
  type ClearVideoMeta,
  POSTER_DATA_URL_PREFIX,
  SPRITE_DATA_URL_PREFIX,
  type SpriteMeta,
} from "./types";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_DURATION_SECONDS,
  MAX_FILE_NAME_LENGTH,
  MAX_MEDIA_SIDE,
  MAX_POSTER_DATA_URL_LENGTH,
  MAX_SPRITE_DATA_URL_LENGTH,
  MAX_SPRITE_FRAMES,
  MAX_SPRITE_FRAME_SIDE,
  MAX_SPRITE_GRID_SIDE,
  MAX_TITLE_LENGTH,
  isIntegerInRange,
} from "./video-limits";

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
/** Enough base64 characters to decode 12 bytes: the RIFF/WEBP header and the JPEG start marker. */
const HEADER_BASE64_LENGTH = 16;
const JPEG_START_MARKER = "\xFF\xD8\xFF";
// Strips C0 controls (except tab and newline), DEL, and bidi override characters.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target
const UNSAFE_TEXT_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

/** Removes control and bidi override characters, trims, and cuts to the limit. */
export function sanitizeText(value: string, maxLength: number): string {
  return value.replace(UNSAFE_TEXT_CHARACTERS, "").trim().slice(0, maxLength);
}

/** Single-line variant: also removes tabs and newlines. */
export function sanitizeLine(value: string, maxLength: number): string {
  return sanitizeText(value.replace(/[\t\n]/g, " "), maxLength);
}

/** Returns the first decoded bytes of a base64 data URL, or null when the value is not one. */
function decodeDataUrlHeader(value: unknown, prefix: string, maxLength: number): string | null {
  if (typeof value !== "string" || value.length > maxLength || !value.startsWith(prefix)) {
    return null;
  }
  const base64 = value.slice(prefix.length);
  if (base64.length < HEADER_BASE64_LENGTH || !BASE64_PATTERN.test(base64)) return null;
  return atob(base64.slice(0, HEADER_BASE64_LENGTH));
}

/** True for a base64 WebP data URL whose bytes really start with the RIFF/WEBP signature. */
export function isWebpDataUrl(value: unknown): value is string {
  const header = decodeDataUrlHeader(value, SPRITE_DATA_URL_PREFIX, MAX_SPRITE_DATA_URL_LENGTH);
  return Boolean(header?.startsWith("RIFF") && header.slice(8, 12) === "WEBP");
}

/** True for a base64 JPEG data URL whose bytes really start with the JPEG start marker. */
export function isJpegDataUrl(value: unknown): value is string {
  const header = decodeDataUrlHeader(value, POSTER_DATA_URL_PREFIX, MAX_POSTER_DATA_URL_LENGTH);
  return header?.startsWith(JPEG_START_MARKER) ?? false;
}

/** Returns an error message, or null when the sprite layout is valid. */
export function validateSpriteLayout(sprite: SpriteMeta): string | null {
  const { frameCount, columns, rows, frameWidth, frameHeight, posterIndex } = sprite;
  if (!isIntegerInRange(frameCount, 1, MAX_SPRITE_FRAMES)) return "Invalid sprite frame count";
  if (
    !isIntegerInRange(columns, 1, MAX_SPRITE_GRID_SIDE) ||
    !isIntegerInRange(rows, 1, MAX_SPRITE_GRID_SIDE) ||
    columns * rows < frameCount
  ) {
    return "Invalid sprite layout";
  }
  if (
    !isIntegerInRange(frameWidth, 1, MAX_SPRITE_FRAME_SIDE) ||
    !isIntegerInRange(frameHeight, 1, MAX_SPRITE_FRAME_SIDE)
  ) {
    return "Invalid sprite frame size";
  }
  if (!isIntegerInRange(posterIndex, 0, frameCount - 1)) return "Invalid sprite poster frame";
  return null;
}

export function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function parseSprite(value: unknown): SpriteMeta | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return undefined;
  const sprite = value as SpriteMeta;
  if (!isWebpDataUrl(sprite.imageUrl) || validateSpriteLayout(sprite) !== null) return undefined;
  const { imageUrl, frameCount, columns, rows, frameWidth, frameHeight, posterIndex } = sprite;
  return { imageUrl, frameCount, columns, rows, frameWidth, frameHeight, posterIndex };
}

/**
 * Checks metadata that the server could not check because it was encrypted.
 * Returns a clean copy, or null when the metadata is broken or hostile.
 */
export function parseClearMeta(value: unknown): ClearVideoMeta | null {
  if (!value || typeof value !== "object") return null;
  const meta = value as Partial<ClearVideoMeta>;
  if (typeof meta.title !== "string" || typeof meta.fileName !== "string") return null;
  if (meta.description !== undefined && typeof meta.description !== "string") return null;

  const sprite = parseSprite(meta.sprite);
  if (sprite === undefined) return null;

  return {
    title: sanitizeLine(meta.title, MAX_TITLE_LENGTH),
    description: sanitizeText(meta.description ?? "", MAX_DESCRIPTION_LENGTH),
    fileName: sanitizeLine(meta.fileName, MAX_FILE_NAME_LENGTH),
    mimeType: toSafeMimeType(meta.mimeType),
    duration: isFiniteInRange(meta.duration, 0, MAX_DURATION_SECONDS) ? meta.duration : 0,
    width: isIntegerInRange(meta.width, 0, MAX_MEDIA_SIDE) ? meta.width : 0,
    height: isIntegerInRange(meta.height, 0, MAX_MEDIA_SIDE) ? meta.height : 0,
    sprite,
  };
}
