import { describe, expect, test } from "bun:test";
import { validateCreateVideoPayload } from "../src/server/video-payload";
import { POSTER_DATA_URL_PREFIX, SPRITE_DATA_URL_PREFIX } from "../src/shared/types";
import { MAX_POSTER_DATA_URL_LENGTH } from "../src/shared/video-limits";
import {
  JPEG_DATA_URL,
  SPRITE,
  WEBP_DATA_URL,
  encryptedUpload,
  pieceHashesFor,
  publicUpload,
} from "./fixtures";

function isValid(body: unknown): boolean {
  return validateCreateVideoPayload(body).ok;
}

describe("validateCreateVideoPayload: media type (VID-100001)", () => {
  test("accepts an allowed video type", () => {
    expect(isValid(publicUpload())).toBe(true);
  });

  test("rejects text/html", () => {
    expect(isValid(publicUpload({ mimeType: "text/html" }))).toBe(false);
  });

  test("rejects image/svg+xml", () => {
    expect(isValid(publicUpload({ mimeType: "image/svg+xml" }))).toBe(false);
  });

  test("rejects a missing media type", () => {
    expect(isValid(publicUpload({ mimeType: undefined }))).toBe(false);
  });
});

describe("validateCreateVideoPayload: piece layout and hashes (VID-100002, VID-100011)", () => {
  test("rejects a piece count that does not match the file size", () => {
    expect(isValid(publicUpload({ pieceCount: 2_000_000_000 }))).toBe(false);
  });

  test("rejects a file larger than the limit", () => {
    const fileSize = 300 * 1024 ** 3;
    const pieceSize = 8 * 1024 * 1024;
    expect(
      isValid(publicUpload({ fileSize, pieceSize, pieceCount: Math.ceil(fileSize / pieceSize) })),
    ).toBe(false);
  });

  test("rejects missing piece hashes", () => {
    expect(isValid(publicUpload({ pieceHashes: undefined }))).toBe(false);
  });

  test("rejects a piece hash list of the wrong length", () => {
    expect(isValid(publicUpload({ pieceHashes: pieceHashesFor(3) }))).toBe(false);
  });

  test("decodes piece hashes to raw bytes", () => {
    const result = validateCreateVideoPayload(publicUpload());
    expect(result.ok && result.payload.pieceHashes?.byteLength).toBe(4 * 32);
  });
});

describe("validateCreateVideoPayload: field types (VID-100011)", () => {
  test("rejects a numeric file name instead of throwing", () => {
    expect(isValid({ ...publicUpload(), fileName: 42 })).toBe(false);
  });

  test("rejects a fingerprint that is not SHA-256 hex", () => {
    expect(isValid(publicUpload({ fingerprint: "not-a-hash-but-long-enough" }))).toBe(false);
  });

  test("removes control and bidi characters from the title", () => {
    const result = validateCreateVideoPayload(publicUpload({ title: "Film‮\u0007 one" }));
    expect(result.ok && result.payload.title).toBe("Film one");
  });

  test("rejects a negative duration", () => {
    expect(isValid(publicUpload({ duration: -5 }))).toBe(false);
  });
});

describe("validateCreateVideoPayload: sprite", () => {
  test("accepts a valid sprite", () => {
    expect(isValid(publicUpload({ sprite: SPRITE }))).toBe(true);
  });

  test("rejects a sprite that is not a WebP data URL", () => {
    expect(
      isValid(publicUpload({ sprite: { ...SPRITE, imageUrl: "https://example.com/a.webp" } })),
    ).toBe(false);
  });

  test("rejects a WebP data URL whose bytes are not WebP", () => {
    const html = `${SPRITE_DATA_URL_PREFIX}${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
    expect(isValid(publicUpload({ sprite: { ...SPRITE, imageUrl: html } }))).toBe(false);
  });

  test("rejects a sprite with a zero-column layout", () => {
    expect(isValid(publicUpload({ sprite: { ...SPRITE, columns: 0 } }))).toBe(false);
  });

  test("rejects a poster frame outside the sprite", () => {
    expect(isValid(publicUpload({ sprite: { ...SPRITE, posterIndex: 16 } }))).toBe(false);
  });

  test("rejects a huge sprite frame", () => {
    expect(isValid(publicUpload({ sprite: { ...SPRITE, frameWidth: 100_000 } }))).toBe(false);
  });
});

describe("validateCreateVideoPayload: poster", () => {
  test("accepts a JPEG poster", () => {
    expect(isValid(publicUpload({ poster: JPEG_DATA_URL }))).toBe(true);
  });

  test("keeps the poster for storage", () => {
    const result = validateCreateVideoPayload(publicUpload({ poster: JPEG_DATA_URL }));
    expect(result.ok && result.payload.poster).toBe(JPEG_DATA_URL);
  });

  test("accepts an upload without a poster", () => {
    expect(isValid(publicUpload({ poster: null }))).toBe(true);
  });

  test("rejects a WebP image as poster", () => {
    expect(isValid(publicUpload({ poster: WEBP_DATA_URL }))).toBe(false);
  });

  test("rejects a JPEG data URL whose bytes are not JPEG", () => {
    const html = `${POSTER_DATA_URL_PREFIX}${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
    expect(isValid(publicUpload({ poster: html }))).toBe(false);
  });

  test("rejects a poster over the size limit", () => {
    const padding = "A".repeat(MAX_POSTER_DATA_URL_LENGTH - JPEG_DATA_URL.length + 4);
    expect(isValid(publicUpload({ poster: `${JPEG_DATA_URL}${padding}` }))).toBe(false);
  });
});

describe("validateCreateVideoPayload: encrypted videos (VID-100013)", () => {
  test("accepts a valid encrypted upload", () => {
    expect(isValid(encryptedUpload())).toBe(true);
  });

  test("requires a room verifier", () => {
    expect(isValid(encryptedUpload({ roomVerifier: undefined }))).toBe(false);
  });

  test("rejects encrypted metadata that is not base64url", () => {
    expect(isValid(encryptedUpload({ encryptedMeta: "<html>" }))).toBe(false);
  });
});
