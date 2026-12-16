import { PIECE_HASH_BYTES, type PieceLayout } from "../../shared/video-limits";
import { type EncryptionContext, encryptPiece, sha256Bytes } from "./crypto";

interface PieceHashJob extends PieceLayout {
  file: Blob;
  /** Encrypted videos hash the ciphertext, because peers send ciphertext. */
  encryption: EncryptionContext | null;
  onProgress?: (percent: number) => void;
}

/** Reads the file piece by piece and returns one SHA-256 digest per piece, as peers will send it. */
export async function computePieceHashes(job: PieceHashJob): Promise<Uint8Array<ArrayBuffer>> {
  const { file, fileSize, pieceSize, pieceCount, encryption, onProgress } = job;
  const hashes = new Uint8Array(pieceCount * PIECE_HASH_BYTES);
  let lastPercent = -1;

  for (let index = 0; index < pieceCount; index++) {
    const start = index * pieceSize;
    const plain = new Uint8Array(
      await file.slice(start, Math.min(start + pieceSize, fileSize)).arrayBuffer(),
    );
    const wire = encryption
      ? await encryptPiece(encryption.key, encryption.salt, index, plain)
      : plain;
    hashes.set(await sha256Bytes(wire), index * PIECE_HASH_BYTES);

    const percent = Math.floor(((index + 1) / pieceCount) * 100);
    if (percent !== lastPercent) {
      lastPercent = percent;
      onProgress?.(percent);
    }
  }
  return hashes;
}

const HTTP_NO_CONTENT = 204;

/**
 * Fetches the expected digests of a video. Returns null when the server has none:
 * old videos (204) or an unknown video (404).
 */
export async function fetchPieceHashes(
  videoId: string,
  pieceCount: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/piece-hashes`);
  if (!res.ok || res.status === HTTP_NO_CONTENT) return null;
  const hashes = new Uint8Array(await res.arrayBuffer());
  if (hashes.byteLength !== pieceCount * PIECE_HASH_BYTES) {
    throw new Error("Piece hash list does not match the video layout");
  }
  return hashes;
}

export async function matchesPieceHash(
  hashes: Uint8Array,
  pieceIndex: number,
  wire: Uint8Array,
): Promise<boolean> {
  const expected = hashes.subarray(
    pieceIndex * PIECE_HASH_BYTES,
    (pieceIndex + 1) * PIECE_HASH_BYTES,
  );
  const actual = await sha256Bytes(wire);
  return (
    expected.byteLength === PIECE_HASH_BYTES && expected.every((byte, i) => byte === actual[i])
  );
}
