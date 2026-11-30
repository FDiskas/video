export type VideoVisibility = "public" | "unlisted" | "encrypted";

export const SPRITE_DATA_URL_PREFIX = "data:image/webp;base64,";
export const POSTER_DATA_URL_PREFIX = "data:image/jpeg;base64,";

/** The server deletes a video after this many days with no seeder. */
export const VIDEO_TTL_DAYS = 30;

/** The server deletes a video after this many days without a sign of life from its owner. */
export const OWNER_TTL_DAYS = 90;

/** Content reports are deleted after this many days (data minimisation). */
export const REPORT_TTL_DAYS = 180;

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
  /** False only for videos published before per-piece hashes existed. */
  hasPieceHashes: boolean;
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
  /** Base64url of one SHA-256 digest per piece, over the bytes that peers send. */
  pieceHashes?: string;
  // For public / unlisted
  title?: string;
  description?: string;
  fileName?: string;
  mimeType?: string;
  duration?: number;
  width?: number;
  height?: number;
  sprite?: SpriteMeta | null;
  /** JPEG data URL of the chosen poster frame, shown in link previews. */
  poster?: string | null;
  // For encrypted
  salt?: string;
  encryptedMeta?: string;
  encryptedMetaIv?: string;
  /** SHA-256 hex of the room token, so only key holders can join the swarm room. */
  roomVerifier?: string;
}

export interface IceConfigResponse {
  iceServers: RTCIceServer[];
  /** True when TURN is configured and the operator offers the "relay only" (hide my IP) mode. */
  relayOnlyAllowed: boolean;
}

export interface SiteInfoResponse {
  operatorName: string | null;
  operatorEmail: string | null;
}

export const REPORT_REASONS = ["illegal", "copyright", "violence", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportPayload {
  reason: ReportReason;
  details?: string;
  contact?: string;
  /** The reporter confirms the notice is accurate and made in good faith (DSA Art. 16(2)(d)). */
  goodFaith: true;
}

/** Upper limit for the text that the administrator writes when removing a video. */
export const MAX_REMOVAL_MESSAGE_LENGTH = 1000;

/** What the administrator decides when removing a reported video. */
export interface ModerationDecision {
  reason: ReportReason;
  /** Shown to everybody who opens the link of the removed video. */
  message: string;
}

export interface VideoRemoval extends ModerationDecision {
  removedAt: number;
}

/** Body of `GET /api/videos/:id` when the video is gone (410). */
export interface GoneVideoResponse {
  error: string;
  /** Set only when the administrator removed the video. */
  removal?: VideoRemoval;
}

export interface AdminReport {
  id: number;
  videoId: string;
  reason: ReportReason;
  details: string;
  contact: string;
  createdAt: number;
  videoVisibility: VideoVisibility;
  /** Null for encrypted videos: the server does not know their title. */
  videoTitle: string | null;
  /** Set when the administrator removed the video; the report stays as a record. */
  removal: VideoRemoval | null;
  seederCount: number;
}

export interface AdminReportsResponse {
  reports: AdminReport[];
}

/** Removal texts that the administrator saved, one per report reason. */
export type ModerationTemplates = Partial<Record<ReportReason, string>>;

export interface ModerationTemplatesResponse {
  templates: ModerationTemplates;
}

export interface SwarmTotals {
  /** Videos with at least one peer in their swarm room. */
  activeVideos: number;
  /** Videos with at least one seeder. */
  seededVideos: number;
  peers: number;
}

export interface AdminStats {
  videos: Record<VideoVisibility, number>;
  totalVideoBytes: number;
  reports: number;
  reportsLastDay: number;
  /** Videos that still exist and have at least one report. */
  reportedVideos: number;
  expiredVideos: number;
  /** Videos that the administrator removed. */
  removedVideos: number;
  swarm: SwarmTotals;
}

// WebSocket signaling & swarm tracker protocol
export type ClientWsMessage =
  | { type: "subscribe-gallery" }
  | { type: "unsubscribe-gallery" }
  | { type: "join-room"; videoId: string; peerId: string; isSeeder: boolean; roomToken?: string }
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

export type ServerErrorCode =
  | "invalid-message"
  | "rate-limited"
  | "unknown-video"
  | "room-auth"
  | "too-many-rooms";

export type ServerWsMessage =
  | { type: "pong" }
  | { type: "gallery-stats"; stats: Record<string, { seeders: number; peers: number }> }
  | { type: "video-stats"; videoId: string; seeders: number; peers: number }
  | { type: "video-created"; video: PublicOrUnlistedVideo }
  | { type: "video-deleted"; videoId: string }
  | { type: "room-peers"; videoId: string; selfPeerId: string; peers: RoomPeerInfo[] }
  | { type: "peer-joined"; videoId: string; peer: RoomPeerInfo }
  | { type: "peer-updated"; videoId: string; peer: RoomPeerInfo }
  | { type: "peer-left"; videoId: string; peerId: string }
  | {
      type: "signal";
      videoId: string;
      fromPeerId: string;
      data: SignalPayload;
    }
  | { type: "error"; code: ServerErrorCode; videoId?: string };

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

const MIB = 1024 * 1024;

export function choosePieceSize(fileSize: number): number {
  if (fileSize < 500 * MIB) return 256 * 1024;
  if (fileSize < 2048 * MIB) return 512 * 1024;
  if (fileSize < 10240 * MIB) return MIB;
  if (fileSize < 102400 * MIB) return 2 * MIB;
  return 4 * MIB;
}

export function computePieceCount(fileSize: number, pieceSize: number): number {
  if (fileSize <= 0) return 0;
  return Math.ceil(fileSize / pieceSize);
}
