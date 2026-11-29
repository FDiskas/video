import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ServerWebSocket } from "bun";
import { TokenBucket } from "../shared/token-bucket";
import type {
  ClientWsMessage,
  PublicOrUnlistedVideo,
  RoomPeerInfo,
  ServerErrorCode,
  ServerWsMessage,
  SwarmTotals,
  VideoVisibility,
} from "../shared/types";
import type { VideoAccess } from "./db";
import { parseClientMessage } from "./ws-messages";

const MESSAGE_BURST = 400;
const MESSAGES_PER_SECOND = 100;
const DEFAULT_MAX_ROOMS_PER_CONNECTION = 100;
const DEFAULT_GALLERY_FLUSH_MS = 1000;
const POLICY_VIOLATION_CLOSE_CODE = 1008;

export interface WsConnectionData {
  id: string;
  /** Client address group (see `clientIpKey`), used to count distinct seeders. */
  ipKey: string;
  gallerySubscribed: boolean;
  /** videoId -> peerId registered by this socket */
  rooms: Map<string, string>;
  messageBudget: TokenBucket;
}

export function createConnectionData(id: string, ipKey: string): WsConnectionData {
  return {
    id,
    ipKey,
    gallerySubscribed: false,
    rooms: new Map(),
    messageBudget: new TokenBucket(MESSAGE_BURST, MESSAGES_PER_SECOND),
  };
}

type TrackerSocket = ServerWebSocket<WsConnectionData>;
type JoinRoomMessage = Extract<ClientWsMessage, { type: "join-room" }>;
type SignalMessage = Extract<ClientWsMessage, { type: "signal" }>;

interface RoomMember {
  peerId: string;
  isSeeder: boolean;
  ws: TrackerSocket;
}

interface Room {
  visibility: VideoVisibility;
  members: Map<string, RoomMember>;
}

export interface SwarmTrackerOptions {
  /** Returns null for a video that does not exist. */
  lookupVideo: (videoId: string) => VideoAccess | null;
  /** 0 sends gallery stats at once; otherwise they are batched. */
  galleryFlushMs?: number;
  maxRoomsPerConnection?: number;
}

function newPeerId(): string {
  return `p_${randomBytes(8).toString("base64url")}`;
}

function matchesRoomVerifier(roomToken: string | undefined, verifierHash: string): boolean {
  if (!roomToken) return false;
  const actual = new Bun.CryptoHasher("sha256").update(roomToken).digest();
  const expected = Buffer.from(verifierHash, "hex");
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected);
}

export class SwarmTracker {
  private readonly rooms = new Map<string, Room>();
  private readonly gallerySubscribers = new Set<TrackerSocket>();
  private readonly pendingGalleryStats = new Set<string>();
  private galleryFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly lookupVideo: SwarmTrackerOptions["lookupVideo"];
  private readonly galleryFlushMs: number;
  private readonly maxRoomsPerConnection: number;

  constructor(options: SwarmTrackerOptions) {
    this.lookupVideo = options.lookupVideo;
    this.galleryFlushMs = options.galleryFlushMs ?? DEFAULT_GALLERY_FLUSH_MS;
    this.maxRoomsPerConnection = options.maxRoomsPerConnection ?? DEFAULT_MAX_ROOMS_PER_CONNECTION;
  }

  private send(ws: TrackerSocket, msg: ServerWsMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket may already be closed
    }
  }

  private sendError(ws: TrackerSocket, code: ServerErrorCode, videoId?: string): void {
    this.send(ws, { type: "error", code, videoId });
  }

  /** Seeders count once per client address, so one host cannot fake many seeders. */
  getRoomStats(videoId: string): { seeders: number; peers: number } {
    const room = this.rooms.get(videoId);
    if (!room) return { seeders: 0, peers: 0 };
    const seederAddresses = new Set<string>();
    for (const member of room.members.values()) {
      if (member.isSeeder) seederAddresses.add(member.ws.data.ipKey);
    }
    return { seeders: seederAddresses.size, peers: room.members.size };
  }

  getTotals(): SwarmTotals {
    const totals: SwarmTotals = { activeVideos: 0, seededVideos: 0, peers: 0 };
    for (const videoId of this.rooms.keys()) {
      const { seeders, peers } = this.getRoomStats(videoId);
      if (peers > 0) totals.activeVideos += 1;
      if (seeders > 0) totals.seededVideos += 1;
      totals.peers += peers;
    }
    return totals;
  }

  listSeededVideoIds(): string[] {
    return Array.from(this.rooms.keys()).filter(
      (videoId) => this.getRoomStats(videoId).seeders > 0,
    );
  }

  /** Stats of public videos only: unlisted and encrypted ids must stay secret. */
  getPublicStats(): Record<string, { seeders: number; peers: number }> {
    const out: Record<string, { seeders: number; peers: number }> = {};
    for (const [videoId, room] of this.rooms.entries()) {
      if (room.visibility === "public" && room.members.size > 0) {
        out[videoId] = this.getRoomStats(videoId);
      }
    }
    return out;
  }

  broadcastPublicVideoCreated(video: PublicOrUnlistedVideo): void {
    const msg: ServerWsMessage = {
      type: "video-created",
      video: { ...video, ...this.toCounts(video.id) },
    };
    for (const ws of this.gallerySubscribers) {
      this.send(ws, msg);
    }
  }

  broadcastVideoDeleted(videoId: string, visibility: VideoVisibility): void {
    if (visibility === "public") {
      const msg: ServerWsMessage = { type: "video-deleted", videoId };
      for (const ws of this.gallerySubscribers) {
        this.send(ws, msg);
      }
    }
    const room = this.rooms.get(videoId);
    for (const member of room?.members.values() ?? []) {
      member.ws.data.rooms.delete(videoId);
    }
    this.rooms.delete(videoId);
    this.pendingGalleryStats.delete(videoId);
  }

  private toCounts(videoId: string): { seederCount: number; peerCount: number } {
    const { seeders, peers } = this.getRoomStats(videoId);
    return { seederCount: seeders, peerCount: peers };
  }

  private broadcastStats(videoId: string, visibility: VideoVisibility): void {
    const { seeders, peers } = this.getRoomStats(videoId);
    const msg: ServerWsMessage = { type: "video-stats", videoId, seeders, peers };
    for (const member of this.rooms.get(videoId)?.members.values() ?? []) {
      this.send(member.ws, msg);
    }
    if (visibility === "public") this.queueGalleryStats(videoId);
  }

  private queueGalleryStats(videoId: string): void {
    this.pendingGalleryStats.add(videoId);
    if (this.galleryFlushMs <= 0) {
      this.flushGalleryStats();
      return;
    }
    this.galleryFlushTimer ??= setTimeout(() => this.flushGalleryStats(), this.galleryFlushMs);
  }

  private flushGalleryStats(): void {
    this.galleryFlushTimer = null;
    for (const videoId of this.pendingGalleryStats) {
      const { seeders, peers } = this.getRoomStats(videoId);
      const msg: ServerWsMessage = { type: "video-stats", videoId, seeders, peers };
      for (const ws of this.gallerySubscribers) {
        this.send(ws, msg);
      }
    }
    this.pendingGalleryStats.clear();
  }

  handleMessage(ws: TrackerSocket, raw: string | Buffer): void {
    if (!ws.data.messageBudget.take()) {
      this.sendError(ws, "rate-limited");
      ws.close(POLICY_VIOLATION_CLOSE_CODE, "Too many messages");
      return;
    }

    const msg = parseClientMessage(typeof raw === "string" ? raw : raw.toString("utf8"));
    if (!msg) {
      this.sendError(ws, "invalid-message");
      return;
    }

    switch (msg.type) {
      case "ping":
        this.send(ws, { type: "pong" });
        return;

      case "subscribe-gallery":
        ws.data.gallerySubscribed = true;
        this.gallerySubscribers.add(ws);
        this.send(ws, { type: "gallery-stats", stats: this.getPublicStats() });
        return;

      case "unsubscribe-gallery":
        ws.data.gallerySubscribed = false;
        this.gallerySubscribers.delete(ws);
        return;

      case "join-room":
        this.joinRoom(ws, msg);
        return;

      case "update-role":
        this.updateRole(ws, msg.videoId, msg.isSeeder);
        return;

      case "leave-room":
        this.leaveRoom(ws, msg.videoId);
        return;

      case "signal":
        this.relaySignal(ws, msg);
        return;
    }
  }

  /** Checks that the video exists, that the peer may enter, and that the socket has room left. */
  private admitToRoom(ws: TrackerSocket, msg: JoinRoomMessage): VideoAccess | null {
    const access = this.lookupVideo(msg.videoId);
    if (!access) {
      this.sendError(ws, "unknown-video", msg.videoId);
      return null;
    }
    if (access.roomVerifierHash && !matchesRoomVerifier(msg.roomToken, access.roomVerifierHash)) {
      this.sendError(ws, "room-auth", msg.videoId);
      return null;
    }
    const isNewRoomForSocket = !ws.data.rooms.has(msg.videoId);
    if (isNewRoomForSocket && ws.data.rooms.size >= this.maxRoomsPerConnection) {
      this.sendError(ws, "too-many-rooms", msg.videoId);
      return null;
    }
    return access;
  }

  /** Keeps the requested id unless another socket owns it; never lets one socket take over another. */
  private choosePeerId(room: Room, requested: string, ws: TrackerSocket): string {
    const owner = room.members.get(requested);
    if (!owner || owner.ws === ws) return requested;
    let peerId = newPeerId();
    while (room.members.has(peerId)) peerId = newPeerId();
    return peerId;
  }

  private joinRoom(ws: TrackerSocket, msg: JoinRoomMessage): void {
    const access = this.admitToRoom(ws, msg);
    if (!access) return;

    const { videoId, isSeeder } = msg;
    let room = this.rooms.get(videoId);
    if (!room) {
      room = { visibility: access.visibility, members: new Map() };
      this.rooms.set(videoId, room);
    }

    const peerId = this.choosePeerId(room, msg.peerId, ws);
    const previousPeerId = ws.data.rooms.get(videoId);
    if (previousPeerId && previousPeerId !== peerId) {
      this.removeMember(room, videoId, previousPeerId);
    }

    const existingPeers: RoomPeerInfo[] = [];
    for (const member of room.members.values()) {
      if (member.peerId !== peerId) {
        existingPeers.push({ peerId: member.peerId, isSeeder: member.isSeeder });
      }
    }

    room.members.set(peerId, { peerId, isSeeder, ws });
    ws.data.rooms.set(videoId, peerId);

    this.send(ws, { type: "room-peers", videoId, selfPeerId: peerId, peers: existingPeers });

    const joinedMsg: ServerWsMessage = { type: "peer-joined", videoId, peer: { peerId, isSeeder } };
    for (const member of room.members.values()) {
      if (member.peerId !== peerId) this.send(member.ws, joinedMsg);
    }

    this.broadcastStats(videoId, room.visibility);
  }

  /** Returns the member that belongs to this socket, never a member of another socket. */
  private ownMember(ws: TrackerSocket, videoId: string): { room: Room; member: RoomMember } | null {
    const peerId = ws.data.rooms.get(videoId);
    const room = this.rooms.get(videoId);
    const member = peerId ? room?.members.get(peerId) : undefined;
    return room && member && member.ws === ws ? { room, member } : null;
  }

  private updateRole(ws: TrackerSocket, videoId: string, isSeeder: boolean): void {
    const own = this.ownMember(ws, videoId);
    if (!own || own.member.isSeeder === isSeeder) return;

    own.member.isSeeder = isSeeder;
    const { peerId } = own.member;
    const updateMsg: ServerWsMessage = {
      type: "peer-updated",
      videoId,
      peer: { peerId, isSeeder },
    };
    for (const member of own.room.members.values()) {
      if (member.peerId !== peerId) this.send(member.ws, updateMsg);
    }
    this.broadcastStats(videoId, own.room.visibility);
  }

  private removeMember(room: Room, videoId: string, peerId: string): void {
    room.members.delete(peerId);
    const leftMsg: ServerWsMessage = { type: "peer-left", videoId, peerId };
    for (const member of room.members.values()) {
      this.send(member.ws, leftMsg);
    }
  }

  private leaveRoom(ws: TrackerSocket, videoId: string): void {
    const own = this.ownMember(ws, videoId);
    ws.data.rooms.delete(videoId);
    if (!own) return;

    this.removeMember(own.room, videoId, own.member.peerId);
    if (own.room.members.size === 0) this.rooms.delete(videoId);
    this.broadcastStats(videoId, own.room.visibility);
  }

  private relaySignal(ws: TrackerSocket, msg: SignalMessage): void {
    const own = this.ownMember(ws, msg.videoId);
    const target = own?.room.members.get(msg.targetPeerId);
    if (!own || !target) return;

    this.send(target.ws, {
      type: "signal",
      videoId: msg.videoId,
      fromPeerId: own.member.peerId,
      data: msg.data,
    });
  }

  handleDisconnect(ws: TrackerSocket): void {
    this.gallerySubscribers.delete(ws);
    for (const videoId of Array.from(ws.data.rooms.keys())) {
      this.leaveRoom(ws, videoId);
    }
  }
}
