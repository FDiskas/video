import { isBase64Url, isSha256Hex } from "../shared/ids";
import { isAllowedVideoMimeType } from "../shared/media";
import type { CreateVideoPayload, SpriteMeta, VideoVisibility } from "../shared/types";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_DURATION_SECONDS,
  MAX_ENCRYPTED_META_LENGTH,
  MAX_FILE_NAME_LENGTH,
  MAX_MEDIA_SIDE,
  MAX_TITLE_LENGTH,
  PIECE_HASH_BYTES,
  isIntegerInRange,
  isValidPieceLayout,
} from "../shared/video-limits";
import {
  isFiniteInRange,
  isJpegDataUrl,
  isWebpDataUrl,
  sanitizeLine,
  sanitizeText,
  validateSpriteLayout,
} from "../shared/video-validation";

const MIN_SALT_LENGTH = 16;
const MAX_SALT_LENGTH = 128;
/** A 12-byte AES-GCM IV is 16 base64url characters. */
const IV_LENGTH = 16;
const DEFAULT_FILE_NAME = "video";

/** A validated video, ready to store. Piece hashes are raw bytes, not base64url. */
export interface NewVideo extends Omit<CreateVideoPayload, "pieceHashes" | "roomVerifier"> {
  pieceHashes?: Uint8Array | null;
  roomVerifier?: string | null;
}

export type ValidationResult<T> = { ok: true; payload: T } | { ok: false; error: string };

type Fields = Partial<Record<keyof CreateVideoPayload, unknown>>;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function isVisibility(value: unknown): value is VideoVisibility {
  return value === "public" || value === "unlisted" || value === "encrypted";
}

function decodePieceHashes(value: unknown, pieceCount: number): Uint8Array | null {
  const expectedBytes = pieceCount * PIECE_HASH_BYTES;
  const expectedLength = Math.ceil((expectedBytes * 4) / 3);
  if (!isBase64Url(value, expectedLength, expectedLength)) return null;
  const bytes = new Uint8Array(Buffer.from(value, "base64url"));
  return bytes.byteLength === expectedBytes ? bytes : null;
}

function validateEncryptedFields(fields: Fields): string | null {
  if (!isBase64Url(fields.salt, MIN_SALT_LENGTH, MAX_SALT_LENGTH)) return "Invalid encryption salt";
  if (!isBase64Url(fields.encryptedMeta, 1, MAX_ENCRYPTED_META_LENGTH)) {
    return "Invalid encrypted metadata payload";
  }
  if (!isBase64Url(fields.encryptedMetaIv, IV_LENGTH, IV_LENGTH)) {
    return "Invalid encrypted metadata IV";
  }
  if (!isSha256Hex(fields.roomVerifier)) return "Invalid room verifier";
  return null;
}

function validateSprite(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return "Invalid sprite";
  const sprite = value as SpriteMeta;
  if (!isWebpDataUrl(sprite.imageUrl)) return "Sprite must be a WebP data URL up to 450 KB";
  return validateSpriteLayout(sprite);
}

function validatePoster(value: unknown): string | null {
  if (value === null || value === undefined || isJpegDataUrl(value)) return null;
  return "Poster must be a JPEG data URL up to 400 KB";
}

function validateClearFields(fields: Fields): string | null {
  const { title, description, fileName, mimeType, duration, width, height } = fields;
  if (typeof title !== "string" || sanitizeLine(title, MAX_TITLE_LENGTH).length === 0) {
    return `Title is required and must be <= ${MAX_TITLE_LENGTH} characters`;
  }
  if (title.length > MAX_TITLE_LENGTH) return `Title must be <= ${MAX_TITLE_LENGTH} characters`;
  if (description !== undefined && typeof description !== "string") return "Invalid description";
  if (typeof description === "string" && description.length > MAX_DESCRIPTION_LENGTH) {
    return `Description must be <= ${MAX_DESCRIPTION_LENGTH} characters`;
  }
  if (fileName !== undefined && typeof fileName !== "string") return "Invalid file name";
  if (!isAllowedVideoMimeType(mimeType)) return "Unsupported video type";
  if (duration !== undefined && !isFiniteInRange(duration, 0, MAX_DURATION_SECONDS)) {
    return "Invalid duration";
  }
  if (width !== undefined && !isIntegerInRange(width, 0, MAX_MEDIA_SIDE)) return "Invalid width";
  if (height !== undefined && !isIntegerInRange(height, 0, MAX_MEDIA_SIDE)) return "Invalid height";
  return validateSprite(fields.sprite) ?? validatePoster(fields.poster);
}

function toClearVideo(fields: Fields): Partial<NewVideo> {
  return {
    title: sanitizeLine(fields.title as string, MAX_TITLE_LENGTH),
    description: sanitizeText(
      (fields.description as string | undefined) ?? "",
      MAX_DESCRIPTION_LENGTH,
    ),
    fileName: sanitizeLine(
      (fields.fileName as string | undefined) ?? DEFAULT_FILE_NAME,
      MAX_FILE_NAME_LENGTH,
    ),
    mimeType: fields.mimeType as string,
    duration: (fields.duration as number | undefined) ?? 0,
    width: (fields.width as number | undefined) ?? 0,
    height: (fields.height as number | undefined) ?? 0,
    sprite: (fields.sprite as SpriteMeta | null | undefined) ?? null,
    poster: (fields.poster as string | null | undefined) ?? null,
  };
}

function toEncryptedVideo(fields: Fields): Partial<NewVideo> {
  return {
    salt: fields.salt as string,
    encryptedMeta: fields.encryptedMeta as string,
    encryptedMetaIv: fields.encryptedMetaIv as string,
    roomVerifier: fields.roomVerifier as string,
  };
}

/** Checks the type, range, and length of every field of `POST /api/videos`. */
export function validateCreateVideoPayload(body: unknown): ValidationResult<NewVideo> {
  if (!body || typeof body !== "object") return fail("Invalid JSON body");
  const fields = body as Fields;
  const { visibility, fileSize, pieceSize, pieceCount, fingerprint, ownerTokenHash } = fields;

  if (!isVisibility(visibility)) return fail("Invalid visibility mode");
  const layout = { fileSize, pieceSize, pieceCount } as {
    fileSize: number;
    pieceSize: number;
    pieceCount: number;
  };
  if (!isValidPieceLayout(layout)) return fail("Invalid file size or piece layout");
  if (!isSha256Hex(fingerprint)) return fail("Invalid fingerprint");
  if (!isSha256Hex(ownerTokenHash)) return fail("Invalid ownerTokenHash");

  const pieceHashes = decodePieceHashes(fields.pieceHashes, layout.pieceCount);
  if (!pieceHashes) return fail("Invalid piece hashes");

  const isEncrypted = visibility === "encrypted";
  const fieldError = isEncrypted ? validateEncryptedFields(fields) : validateClearFields(fields);
  if (fieldError) return fail(fieldError);

  return {
    ok: true,
    payload: {
      visibility,
      ...layout,
      fingerprint,
      ownerTokenHash,
      pieceHashes,
      ...(isEncrypted ? toEncryptedVideo(fields) : toClearVideo(fields)),
    },
  };
}
