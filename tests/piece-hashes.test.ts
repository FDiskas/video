import { describe, expect, test } from "bun:test";
import {
  deriveRoomToken,
  importKeyFromBase64Url,
  randomBytes,
  toBase64Url,
} from "../src/client/lib/crypto";
import { isStrongEnoughPassword } from "../src/client/lib/password-policy";
import { computePieceHashes, matchesPieceHash } from "../src/client/lib/piece-hashes";

/** A random AES key; PBKDF2 with 600,000 rounds would make the tests slow. */
function randomKey(): Promise<CryptoKey> {
  return importKeyFromBase64Url(toBase64Url(randomBytes(32)));
}

const PIECE_SIZE = 4;
const FILE = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])]);
const LAYOUT = { file: FILE, fileSize: 10, pieceSize: PIECE_SIZE, pieceCount: 3, encryption: null };

describe("piece hashes (VID-100002)", () => {
  test("a genuine piece matches its hash", async () => {
    const hashes = await computePieceHashes(LAYOUT);
    expect(await matchesPieceHash(hashes, 1, new Uint8Array([5, 6, 7, 8]))).toBe(true);
  });

  test("a forged piece does not match", async () => {
    const hashes = await computePieceHashes(LAYOUT);
    expect(await matchesPieceHash(hashes, 1, new Uint8Array([5, 6, 7, 9]))).toBe(false);
  });

  test("the short last piece matches its hash", async () => {
    const hashes = await computePieceHashes(LAYOUT);
    expect(await matchesPieceHash(hashes, 2, new Uint8Array([9, 10]))).toBe(true);
  });

  test("encrypted videos hash the ciphertext, not the plaintext", async () => {
    const hashes = await computePieceHashes({
      ...LAYOUT,
      encryption: { key: await randomKey(), salt: randomBytes(16) },
    });
    expect(await matchesPieceHash(hashes, 0, new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });
});

describe("room token (VID-100013)", () => {
  const salt = toBase64Url(randomBytes(16));

  test("is the same for the same key and salt", async () => {
    const key = await randomKey();
    expect(await deriveRoomToken(key, salt)).toBe(await deriveRoomToken(key, salt));
  });

  test("differs for another key", async () => {
    const [keyA, keyB] = await Promise.all([randomKey(), randomKey()]);
    expect(await deriveRoomToken(keyA, salt)).not.toBe(await deriveRoomToken(keyB, salt));
  });
});

describe("password policy (VID-100005)", () => {
  test("rejects a 4-character password", () => {
    expect(isStrongEnoughPassword("film")).toBe(false);
  });

  test("rejects a long password with little variety", () => {
    expect(isStrongEnoughPassword("abababababab")).toBe(false);
  });

  test("accepts a long varied passphrase", () => {
    expect(isStrongEnoughPassword("Kino-vakaras-2026")).toBe(true);
  });
});
