import type { ServerWebSocket } from "bun";
import type { VideoAccess } from "../src/server/db";
import { SwarmTracker, type WsConnectionData, createConnectionData } from "../src/server/tracker";
import type { NewVideo } from "../src/server/video-payload";
import {
  type CreateVideoPayload,
  POSTER_DATA_URL_PREFIX,
  SPRITE_DATA_URL_PREFIX,
  type ServerWsMessage,
  type SpriteMeta,
} from "../src/shared/types";
import { PIECE_HASH_BYTES } from "../src/shared/video-limits";

/** A data URL whose bytes start with a real RIFF/WEBP header. */
export const WEBP_DATA_URL = `${SPRITE_DATA_URL_PREFIX}${Buffer.from("RIFF$\u0000\u0000\u0000WEBPVP8 ", "latin1").toString("base64")}`;

/** A data URL whose bytes start with a real JPEG start marker (SOI + APP0). */
export const JPEG_DATA_URL = `${POSTER_DATA_URL_PREFIX}${Buffer.from("\xFF\xD8\xFF\xE0\u0000\u0010JFIF\u0000\u0001", "latin1").toString("base64")}`;

export const SPRITE: SpriteMeta = {
  imageUrl: WEBP_DATA_URL,
  frameCount: 16,
  columns: 4,
  rows: 4,
  frameWidth: 320,
  frameHeight: 180,
  posterIndex: 2,
};

const PIECE_SIZE = 256 * 1024;
const FILE_SIZE = 1_000_000;
const PIECE_COUNT = Math.ceil(FILE_SIZE / PIECE_SIZE);

export function pieceHashesFor(pieceCount: number): string {
  return Buffer.alloc(pieceCount * PIECE_HASH_BYTES, 7).toString("base64url");
}

/** A valid `POST /api/videos` body for a public video. */
export function publicUpload(overrides: Partial<CreateVideoPayload> = {}): CreateVideoPayload {
  return {
    visibility: "public",
    title: "Video",
    fileName: "a.mp4",
    mimeType: "video/mp4",
    sprite: null,
    fileSize: FILE_SIZE,
    pieceSize: PIECE_SIZE,
    pieceCount: PIECE_COUNT,
    fingerprint: "a".repeat(64),
    ownerTokenHash: "b".repeat(64),
    pieceHashes: pieceHashesFor(PIECE_COUNT),
    ...overrides,
  };
}

/** A valid `POST /api/videos` body for an encrypted video. */
export function encryptedUpload(overrides: Partial<CreateVideoPayload> = {}): CreateVideoPayload {
  return {
    visibility: "encrypted",
    fileSize: FILE_SIZE,
    pieceSize: PIECE_SIZE,
    pieceCount: PIECE_COUNT,
    fingerprint: "c".repeat(64),
    ownerTokenHash: "b".repeat(64),
    pieceHashes: pieceHashesFor(PIECE_COUNT),
    salt: "c2FsdHNhbHRzYWx0c2FsdA",
    encryptedMeta: "Y2lwaGVydGV4dA",
    encryptedMetaIv: "aXZpdml2aXZpdml2",
    roomVerifier: "d".repeat(64),
    ...overrides,
  };
}

/** A stored public video, as `VideoDatabase.createVideo` expects it. */
export function publicVideo(sprite: SpriteMeta | null = null): NewVideo {
  const { pieceHashes: _wireHashes, ...rest } = publicUpload({ sprite });
  return { ...rest, pieceHashes: new Uint8Array(PIECE_COUNT * PIECE_HASH_BYTES) };
}

export interface MockSocket {
  ws: ServerWebSocket<WsConnectionData>;
  sent: ServerWsMessage[];
  closed: boolean;
}

export function createMockSocket(id: string, ipKey = `10.0.0.${id.length}`): MockSocket {
  const mock: MockSocket = { ws: undefined as never, sent: [], closed: false };
  mock.ws = {
    data: createConnectionData(id, ipKey),
    send(payload: string) {
      mock.sent.push(JSON.parse(payload) as ServerWsMessage);
    },
    close() {
      mock.closed = true;
    },
  } as unknown as ServerWebSocket<WsConnectionData>;
  return mock;
}

/** A tracker that knows the given videos and sends gallery stats at once. */
export function createTracker(
  videos: Record<string, VideoAccess>,
  maxRoomsPerConnection?: number,
): SwarmTracker {
  return new SwarmTracker({
    lookupVideo: (id) => videos[id] ?? null,
    galleryFlushMs: 0,
    maxRoomsPerConnection,
  });
}

export function sendJson(tracker: SwarmTracker, socket: MockSocket, message: unknown): void {
  tracker.handleMessage(socket.ws, JSON.stringify(message));
}
