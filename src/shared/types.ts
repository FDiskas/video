export type VideoVisibility = "public" | "unlisted" | "encrypted";

export const SPRITE_DATA_URL_PREFIX = "data:image/webp;base64,";

/** The server deletes a video after this many days with no seeder. */
export const VIDEO_TTL_DAYS = 30;

export interface SpriteLayout {
  frameCount: number;
  columns: number;
  rows: number;
  frameWidth: number;
  frameHeight: number;
  posterIndex: number;
}

export interface SpriteMeta extends SpriteLayout {
  /**
   * A WebP data URL while the sprite is built, uploaded, or kept inside encrypted metadata.
   * The server stores the image as a file and returns its HTTP URL instead.
   */
  imageUrl: string;
}

export interface ClearVideoMeta {
  title: string;
  description: string;
  fileName: string;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  sprite: SpriteMeta | null;
}

export interface VideoRecordBase {
  id: string;
  visibility: VideoVisibility;
  fileSize: number;
  pieceSize: number;
  pieceCount: number;
  fingerprint: string;
  createdAt: number;
  seederCount: number;
  peerCount: number;
}

export interface PublicOrUnlistedVideo extends VideoRecordBase {
  visibility: "public" | "unlisted";
  title: string;
  description: string;
  fileName: string;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  sprite: SpriteMeta | null;
}

export interface EncryptedVideoRecord extends VideoRecordBase {
  visibility: "encrypted";
  salt: string;
  encryptedMeta: string;
  encryptedMetaIv: string;
}

export type VideoRecord = PublicOrUnlistedVideo | EncryptedVideoRecord;

export interface CreateVideoPayload {
  visibility: VideoVisibility;
  fileSize: number;
  pieceSize: number;
  pieceCount: number;
  fingerprint: string;
  ownerTokenHash: string;
  // For public / unlisted
  title?: string;
  description?: string;
  fileName?: string;
  mimeType?: string;
  duration?: number;
  width?: number;
  height?: number;
  sprite?: SpriteMeta | null;
  // For encrypted
  salt?: string;
  encryptedMeta?: string;
  encryptedMetaIv?: string;
}

export interface IceConfigResponse {
  iceServers: RTCIceServer[];
}

// WebSocket signaling & swarm tracker protocol
export type ClientWsMessage =
  | { type: "subscribe-gallery" }
  | { type: "unsubscribe-gallery" }
  | { type: "join-room"; videoId: string; peerId: string; isSeeder: boolean }
  | { type: "update-role"; videoId: string; isSeeder: boolean }
  | { type: "leave-room"; videoId: string }
  | {
      type: "signal";
      videoId: string;
      targetPeerId: string;
      data: SignalPayload;
    }
  | { type: "ping" };

export type SignalPayload =
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "ice"; candidate: RTCIceCandidateInit };

export interface RoomPeerInfo {
  peerId: string;
  isSeeder: boolean;
}

export type ServerWsMessage =
  | { type: "pong" }
  | { type: "gallery-stats"; stats: Record<string, { seeders: number; peers: number }> }
  | { type: "video-stats"; videoId: string; seeders: number; peers: number }
  | { type: "video-created"; video: PublicOrUnlistedVideo }
  | { type: "video-deleted"; videoId: string }
  | { type: "room-peers"; videoId: string; peers: RoomPeerInfo[] }
  | { type: "peer-joined"; videoId: string; peer: RoomPeerInfo }
  | { type: "peer-updated"; videoId: string; peer: RoomPeerInfo }
  | { type: "peer-left"; videoId: string; peerId: string }
  | {
      type: "signal";
      videoId: string;
      fromPeerId: string;
      data: SignalPayload;
    }
  | { type: "error"; message: string };

export interface ChatMessage {
  id: string;
  peerId: string;
  nickname: string;
  text: string;
  timestamp: number;
  isSelf?: boolean;
}

type SeedRanked = Pick<VideoRecordBase, "seederCount" | "createdAt">;

/** Most seeders first; the newest video wins a tie. */
export function compareBySeedersThenNewest(a: SeedRanked, b: SeedRanked): number {
  return b.seederCount - a.seederCount || b.createdAt - a.createdAt;
}

export function choosePieceSize(fileSize: number): number {
  const MB = 1024 * 1024;
  if (fileSize < 500 * MB) return 256 * 1024; // 256 KB
  if (fileSize < 2048 * MB) return 512 * 1024; // 512 KB
  if (fileSize < 10240 * MB) return 1024 * 1024; // 1 MB
  return 2 * 1024 * 1024; // 2 MB
}

export function computePieceCount(fileSize: number, pieceSize: number): number {
  if (fileSize <= 0) return 0;
  return Math.ceil(fileSize / pieceSize);
}
