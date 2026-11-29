import { describe, expect, test } from "bun:test";
import {
  decryptChatText,
  decryptMetadata,
  decryptPiece,
  deriveKeyFromPassword,
  encryptChatText,
  encryptMetadata,
  encryptPiece,
  exportKeyToBase64Url,
  importKeyFromBase64Url,
  randomBytes,
  sha256Hex,
} from "../src/client/lib/crypto";
import { computeFileFingerprint } from "../src/client/lib/fingerprint";
import { VideoDatabase } from "../src/server/db";
import { SlidingWindowRateLimiter } from "../src/server/rate-limit";
import { validateCreateVideoPayload } from "../src/server/video-payload";
import {
  Bitfield,
  OpCode,
  decodeSwarmMessage,
  encodeBitfield,
  encodeChatFrame,
  encodePieceControl,
  encodePieceFrame,
} from "../src/shared/protocol";
import { choosePieceSize, computePieceCount } from "../src/shared/types";

describe("Swarm binary protocol", () => {
  test("Bitfield tracks pieces and serializes cleanly", () => {
    const bf = new Bitfield(20);
    expect(bf.completedCount).toBe(0);
    expect(bf.isComplete).toBe(false);

    bf.set(0);
    bf.set(7);
    bf.set(19);
    expect(bf.has(0)).toBe(true);
    expect(bf.has(7)).toBe(true);
    expect(bf.has(19)).toBe(true);
    expect(bf.has(8)).toBe(false);
    expect(bf.completedCount).toBe(3);

    const encoded = encodeBitfield(bf.bytes);
    const decoded = decodeSwarmMessage(encoded);
    expect(decoded?.op).toBe(OpCode.BITFIELD);
    if (decoded?.op === OpCode.BITFIELD) {
      const restored = new Bitfield(20, decoded.bitfield);
      expect(restored.completedCount).toBe(3);
      expect(restored.has(19)).toBe(true);
      expect(restored.has(1)).toBe(false);
    }

    const full = Bitfield.full(10);
    expect(full.isComplete).toBe(true);
    expect(full.completedCount).toBe(10);
  });

  test("Control, piece frame, and chat frames round-trip", () => {
    const cancel = decodeSwarmMessage(encodePieceControl(OpCode.CANCEL, 42));
    expect(cancel).toEqual({ op: OpCode.CANCEL, pieceIndex: 42 });

    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    const frame = decodeSwarmMessage(encodePieceFrame(7, 1024, 512, payload));
    expect(frame?.op).toBe(OpCode.PIECE_FRAME);
    if (frame?.op === OpCode.PIECE_FRAME) {
      expect(frame.pieceIndex).toBe(7);
      expect(frame.totalLength).toBe(1024);
      expect(frame.offset).toBe(512);
      expect(Array.from(frame.chunk)).toEqual([10, 20, 30, 40, 50]);
    }

    const chat = decodeSwarmMessage(encodeChatFrame('{"text":"Labas P2P!"}'));
    expect(chat).toEqual({ op: OpCode.CHAT, payload: '{"text":"Labas P2P!"}' });
  });

  test("Dynamic piece size scales with multi-GB files", () => {
    expect(choosePieceSize(50 * 1024 * 1024)).toBe(256 * 1024);
    expect(choosePieceSize(1024 * 1024 * 1024)).toBe(512 * 1024);
    expect(choosePieceSize(5 * 1024 * 1024 * 1024)).toBe(1024 * 1024);
    expect(choosePieceSize(25 * 1024 * 1024 * 1024)).toBe(2 * 1024 * 1024);
    expect(choosePieceSize(200 * 1024 * 1024 * 1024)).toBe(4 * 1024 * 1024);
    expect(computePieceCount(1000, 256)).toBe(4);
  });
});

describe("Zero-knowledge AES-256-GCM crypto", () => {
  test("encrypts & decrypts metadata, pieces, and chat; rejects wrong password", async () => {
    const salt = randomBytes(16);
    const key = await deriveKeyFromPassword("SlaptasKino2026!", salt);
    const exported = await exportKeyToBase64Url(key);
    const imported = await importKeyFromBase64Url(exported);

    const meta = {
      title: "Slaptas 4K filmas",
      description: "Tik draugams",
      fileName: "secret.mp4",
      mimeType: "video/mp4",
      duration: 123.4,
      width: 3840,
      height: 2160,
      sprite: null,
    };

    const { encryptedMeta, encryptedMetaIv } = await encryptMetadata(key, meta);
    const decryptedMeta = await decryptMetadata(imported, encryptedMeta, encryptedMetaIv);
    expect(decryptedMeta).toEqual(meta);

    // Wrong password must fail AES-GCM auth tag
    const wrongKey = await deriveKeyFromPassword("Neteisingas!", salt);
    await expect(decryptMetadata(wrongKey, encryptedMeta, encryptedMetaIv)).rejects.toThrow();

    // Piece round-trip
    const plainChunk = new Uint8Array([1, 2, 3, 4, 5, 99, 255]);
    const cipherChunk = await encryptPiece(key, salt, 15, plainChunk);
    expect(cipherChunk.byteLength).toBeGreaterThan(plainChunk.byteLength);
    const plainBack = await decryptPiece(imported, salt, 15, cipherChunk);
    expect(Array.from(plainBack)).toEqual(Array.from(plainChunk));

    // Decrypting with wrong piece index must fail (IV binds pieceIndex)
    await expect(decryptPiece(imported, salt, 16, cipherChunk)).rejects.toThrow();

    // Chat round-trip
    const encChat = await encryptChatText(key, "Slapta žinutė");
    expect(await decryptChatText(imported, encChat)).toBe("Slapta žinutė");
    expect(await decryptChatText(wrongKey, encChat)).toBeNull();
  });

  test("computeFileFingerprint produces deterministic SHA-256 hex", async () => {
    const blobA = new Blob(["hello world video bytes"]);
    const blobB = new Blob(["hello world video bytes"]);
    const blobC = new Blob(["different bytes"]);
    const fpA = await computeFileFingerprint(blobA);
    const fpB = await computeFileFingerprint(blobB);
    const fpC = await computeFileFingerprint(blobC);
    expect(fpA).toHaveLength(64);
    expect(fpA).toBe(fpB);
    expect(fpA).not.toBe(fpC);
  });
});

describe("SQLite metadata DB & validation", () => {
  test("lists only public videos, hides unlisted and encrypted, enforces owner deletion", async () => {
    const db = new VideoDatabase(":memory:");
    const ownerHash = await sha256Hex("my-secret-owner-token");
    const otherHash = await sha256Hex("other-token");

    db.createVideo("pub1", {
      visibility: "public",
      title: "Viešas video",
      description: "Test",
      fileName: "a.mp4",
      mimeType: "video/mp4",
      duration: 60,
      width: 1920,
      height: 1080,
      sprite: null,
      fileSize: 10_000_000,
      pieceSize: 256 * 1024,
      pieceCount: 40,
      fingerprint: "a".repeat(64),
      ownerTokenHash: ownerHash,
    });

    db.createVideo("unl1", {
      visibility: "unlisted",
      title: "Paslėptas video",
      description: "",
      fileName: "b.mp4",
      mimeType: "video/mp4",
      duration: 30,
      width: 1280,
      height: 720,
      sprite: null,
      fileSize: 5_000_000,
      pieceSize: 256 * 1024,
      pieceCount: 20,
      fingerprint: "b".repeat(64),
      ownerTokenHash: ownerHash,
    });

    db.createVideo("enc1", {
      visibility: "encrypted",
      salt: "randomsalt123456",
      encryptedMeta: "ciphertext",
      encryptedMetaIv: "iv123456789012",
      fileSize: 50_000_000,
      pieceSize: 256 * 1024,
      pieceCount: 200,
      fingerprint: "c".repeat(64),
      ownerTokenHash: ownerHash,
    });

    const gallery = db.listPublicVideos();
    expect(gallery.map((v) => v.id)).toEqual(["pub1"]);

    // Direct lookup still works for unlisted & encrypted
    expect(db.getById("unl1")?.visibility).toBe("unlisted");
    expect(db.getById("enc1")?.visibility).toBe("encrypted");

    // Wrong owner token cannot delete
    expect(db.deleteByOwner("pub1", otherHash)).toBe(false);
    expect(db.deleteByOwner("pub1", ownerHash)).toBe(true);
    expect(db.getById("pub1")).toBeNull();

    db.close();
  });

  test("rate limiter & payload validation enforce limits", () => {
    const limiter = new SlidingWindowRateLimiter(2, 1000);
    expect(limiter.allow("1.2.3.4", 100)).toBe(true);
    expect(limiter.allow("1.2.3.4", 200)).toBe(true);
    expect(limiter.allow("1.2.3.4", 300)).toBe(false);
    expect(limiter.allow("1.2.3.4", 1200)).toBe(true);

    const invalid = validateCreateVideoPayload({
      visibility: "encrypted",
      fileSize: 1000,
      pieceSize: 256 * 1024,
      pieceCount: 1,
      fingerprint: "a".repeat(64),
      ownerTokenHash: "b".repeat(64),
      // missing salt / encryptedMeta / iv
    });
    expect(invalid.ok).toBe(false);
  });

  test("rate limiter forgets keys with no recent hit", () => {
    const limiter = new SlidingWindowRateLimiter(2, 1000);
    limiter.allow("1.2.3.4", 100);
    limiter.prune(1200);
    expect(limiter.trackedKeyCount).toBe(0);
  });
});
