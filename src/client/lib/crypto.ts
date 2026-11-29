import type { ClearVideoMeta } from "../../shared/types";

export interface EncryptionContext {
  key: CryptoKey;
  salt: Uint8Array;
}

const PBKDF2_ITERATIONS = 600_000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const padded =
    input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(length);
  const arr = new Uint8Array(buf);
  crypto.getRandomValues(arr);
  return arr;
}

export function generateOwnerToken(): string {
  return toBase64Url(randomBytes(24));
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const raw = typeof input === "string" ? textEncoder.encode(input) : input;
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", copy));
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return Array.from(await sha256Bytes(input))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const ROOM_TOKEN_CONTEXT = "video-room-access-v1:";

/**
 * A secret that proves key possession to the tracker, so only key holders can join the room
 * of an encrypted video (and see the IP addresses of its peers). The server stores only its
 * SHA-256 hash; the token cannot be turned back into the key.
 */
export async function deriveRoomToken(key: CryptoKey, saltBase64Url: string): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", key);
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    textEncoder.encode(`${ROOM_TOKEN_CONTEXT}${saltBase64Url}`),
  );
  return toBase64Url(new Uint8Array(signature));
}

const GENERATED_PASSWORD_BYTES = 18;
const GENERATED_PASSWORD_GROUP = 6;

/** 144 random bits as four dash-separated groups, for example `aB3x_Q-...`. */
export function generateStrongPassword(): string {
  const text = toBase64Url(randomBytes(GENERATED_PASSWORD_BYTES));
  const groups = text.match(new RegExp(`.{1,${GENERATED_PASSWORD_GROUP}}`, "g")) ?? [text];
  return groups.join("-");
}

export async function deriveKeyFromPassword(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function exportKeyToBase64Url(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", key);
  return toBase64Url(new Uint8Array(raw));
}

export async function importKeyFromBase64Url(b64: string): Promise<CryptoKey> {
  const raw = fromBase64Url(b64);
  if (raw.byteLength !== 32) {
    throw new Error("Invalid AES-256 key length");
  }
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptMetadata(
  key: CryptoKey,
  meta: ClearVideoMeta,
): Promise<{ encryptedMeta: string; encryptedMetaIv: string }> {
  const iv = randomBytes(12);
  const plaintext = textEncoder.encode(JSON.stringify(meta));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return {
    encryptedMeta: toBase64Url(new Uint8Array(cipher)),
    encryptedMetaIv: toBase64Url(iv),
  };
}

export async function decryptMetadata(
  key: CryptoKey,
  encryptedMeta: string,
  encryptedMetaIv: string,
): Promise<ClearVideoMeta> {
  const iv = fromBase64Url(encryptedMetaIv);
  const cipher = fromBase64Url(encryptedMeta);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return JSON.parse(textDecoder.decode(plainBuf)) as ClearVideoMeta;
}

/**
 * Deterministic 12-byte AES-GCM IV per piece:
 * [8 bytes from per-video random salt][4 bytes big-endian pieceIndex]
 * Guaranteed unique for every piece of every video under its key.
 */
function buildPieceIv(salt: Uint8Array, pieceIndex: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(12);
  const iv = new Uint8Array(buf);
  iv.set(salt.subarray(0, 8), 0);
  const view = new DataView(buf);
  view.setUint32(8, pieceIndex, false);
  return iv;
}

export async function encryptPiece(
  key: CryptoKey,
  salt: Uint8Array,
  pieceIndex: number,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const iv = buildPieceIv(salt, pieceIndex);
  const input = new Uint8Array(plaintext.byteLength);
  input.set(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, input);
  return new Uint8Array(cipher);
}

export async function decryptPiece(
  key: CryptoKey,
  salt: Uint8Array,
  pieceIndex: number,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  const iv = buildPieceIv(salt, pieceIndex);
  const input = new Uint8Array(ciphertext.byteLength);
  input.set(ciphertext);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, input);
  return new Uint8Array(plain);
}

export async function encryptChatText(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    textEncoder.encode(plaintext),
  );
  return JSON.stringify({
    e: 1,
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(cipher)),
  });
}

export async function decryptChatText(key: CryptoKey, wrapped: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(wrapped) as { e?: number; iv?: string; ct?: string };
    if (parsed.e !== 1 || !parsed.iv || !parsed.ct) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(parsed.iv) },
      key,
      fromBase64Url(parsed.ct),
    );
    return textDecoder.decode(plain);
  } catch {
    return null;
  }
}
