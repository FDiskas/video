const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;

export const MIN_PIECE_SIZE = 64 * KIB;
export const MAX_PIECE_SIZE = 8 * MIB;
export const MAX_PIECE_COUNT = 65_536;
export const MAX_FILE_SIZE = 256 * GIB;

export const AES_GCM_TAG_BYTES = 16;
/** One SHA-256 digest per piece. */
export const PIECE_HASH_BYTES = 32;

export const MAX_TITLE_LENGTH = 140;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_FILE_NAME_LENGTH = 260;

export const MAX_SPRITE_DATA_URL_LENGTH = 450 * KIB;
export const MAX_SPRITE_FRAMES = 32;
export const MAX_SPRITE_GRID_SIDE = 8;
export const MAX_SPRITE_FRAME_SIDE = 1024;

export const MAX_POSTER_DATA_URL_LENGTH = 400 * KIB;

export const MAX_MEDIA_SIDE = 16_384;
export const MAX_DURATION_SECONDS = 7 * 24 * 60 * 60;

export const MAX_ENCRYPTED_META_LENGTH = 600 * KIB;

export interface PieceLayout {
  fileSize: number;
  pieceSize: number;
  pieceCount: number;
}

export function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** True when the numbers describe a real file split into equal pieces (the last can be shorter). */
export function isValidPieceLayout(layout: PieceLayout): boolean {
  const { fileSize, pieceSize, pieceCount } = layout;
  return (
    isIntegerInRange(fileSize, 1, MAX_FILE_SIZE) &&
    isIntegerInRange(pieceSize, MIN_PIECE_SIZE, MAX_PIECE_SIZE) &&
    isIntegerInRange(pieceCount, 1, MAX_PIECE_COUNT) &&
    pieceCount === Math.ceil(fileSize / pieceSize)
  );
}

export function plainPieceLength(layout: PieceLayout, pieceIndex: number): number {
  const start = pieceIndex * layout.pieceSize;
  return Math.max(0, Math.min(layout.pieceSize, layout.fileSize - start));
}

/** Bytes that travel between peers: encrypted pieces carry an extra AES-GCM tag. */
export function wirePieceLength(
  layout: PieceLayout,
  pieceIndex: number,
  encrypted: boolean,
): number {
  return plainPieceLength(layout, pieceIndex) + (encrypted ? AES_GCM_TAG_BYTES : 0);
}
