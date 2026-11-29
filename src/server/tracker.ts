import type { ServerWebSocket } from "bun";
import type {
  ClientWsMessage,
  PublicOrUnlistedVideo,
  RoomPeerInfo,
  ServerWsMessage,
} from "../shared/types";

export interface WsConnectionData {
  id: string;
  gallerySubscribed: boolean;
  /** videoId -> peerId registered by this socket */
  rooms: Map<string, string>;
}

interface RoomMember {
  peerId: string;
  isSeeder: boolean;
  ws: ServerWebSocket<WsConnectionData>;
}

export class SwarmTracker {
  /** videoId -> (peerId -> RoomMember) */
  private readonly rooms = new Map<string, Map<string, RoomMember>>();
  private readonly gallerySubscribers = new Set<ServerWebSocket<WsConnectionData>>();

  private send(ws: ServerWebSocket<WsConnectionData>, msg: ServerWsMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket may already be closed
    }
  }

  getRoomStats(videoId: string): { seeders: number; peers: number } {
    const room = this.rooms.get(videoId);
    if (!room) return { seeders: 0, peers: 0 };
    let seeders = 0;
    for (const member of room.values()) {
      if (member.isSeeder) seeders++;
    }
    return { seeders, peers: room.size };
  }

  listSeededVideoIds(): string[] {
    return Array.from(this.rooms.keys()).filter(
      (videoId) => this.getRoomStats(videoId).seeders > 0,
    );
  }

  getAllStats(): Record<string, { seeders: number; peers: number }> {
    const out: Record<string, { seeders: number; peers: number }> = {};
    for (const [videoId, room] of this.rooms.entries()) {
      if (room.size > 0) out[videoId] = this.getRoomStats(videoId);
    }
    return out;
  }

  broadcastPublicVideoCreated(video: PublicOrUnlistedVideo): void {
    const stats = this.getRoomStats(video.id);
    const msg: ServerWsMessage = {
      type: "video-created",
      video: {
        ...video,
        seederCount: stats.seeders,
        peerCount: stats.peers,
      },
    };
    for (const ws of this.gallerySubscribers) {
      this.send(ws, msg);
    }
  }

  broadcastVideoDeleted(videoId: string): void {
    const msg: ServerWsMessage = { type: "video-deleted", videoId };
    for (const ws of this.gallerySubscribers) {
      this.send(ws, msg);
    }
    this.rooms.delete(videoId);
  }

  private broadcastStats(videoId: string): void {
    const { seeders, peers } = this.getRoomStats(videoId);
    const msg: ServerWsMessage = { type: "video-stats", videoId, seeders, peers };

    for (const ws of this.gallerySubscribers) {
      this.send(ws, msg);
    }
    const room = this.rooms.get(videoId);
    if (room) {
      for (const member of room.values()) {
        if (!this.gallerySubscribers.has(member.ws)) {
          this.send(member.ws, msg);
        }
      }
    }
  }

  handleMessage(ws: ServerWebSocket<WsConnectionData>, raw: string | Buffer): void {
    const text = typeof raw === "string" ? raw : raw.toString("utf8");
    if (text.length > 64 * 1024) {
      this.send(ws, { type: "error", message: "Message too large" });
      return;
    }

    let msg: ClientWsMessage;
    try {
      msg = JSON.parse(text) as ClientWsMessage;
    } catch {
      this.send(ws, { type: "error", message: "Invalid JSON" });
      return;
    }

    switch (msg.type) {
      case "ping":
        this.send(ws, { type: "pong" });
        return;

      case "subscribe-gallery":
        ws.data.gallerySubscribed = true;
        this.gallerySubscribers.add(ws);
        this.send(ws, { type: "gallery-stats", stats: this.getAllStats() });
        return;

      case "unsubscribe-gallery":
        ws.data.gallerySubscribed = false;
        this.gallerySubscribers.delete(ws);
        return;

      case "join-room":
        this.joinRoom(ws, msg.videoId, msg.peerId, msg.isSeeder);
        return;

      case "update-role":
        this.updateRole(ws, msg.videoId, msg.isSeeder);
        return;

      case "leave-room":
        this.leaveRoom(ws, msg.videoId);
        return;

      case "signal":
        this.relaySignal(ws, msg.videoId, msg.targetPeerId, msg.data);
        return;
    }
  }

  private joinRoom(
    ws: ServerWebSocket<WsConnectionData>,
    videoId: string,
    peerId: string,
    isSeeder: boolean,
  ): void {
    if (!videoId || !peerId || peerId.length > 64 || videoId.length > 64) return;

    let room = this.rooms.get(videoId);
    if (!room) {
      room = new Map();
      this.rooms.set(videoId, room);
    }

    // If socket was already registered in this room under a different peerId, remove old entry
    const prevPeerId = ws.data.rooms.get(videoId);
    if (prevPeerId && prevPeerId !== peerId) {
      room.delete(prevPeerId);
    }

    const existingPeers: RoomPeerInfo[] = [];
    for (const m of room.values()) {
      if (m.peerId !== peerId) {
        existingPeers.push({ peerId: m.peerId, isSeeder: m.isSeeder });
      }
    }

    const member: RoomMember = { peerId, isSeeder, ws };
    room.set(peerId, member);
    ws.data.rooms.set(videoId, peerId);

    // Send existing peer roster to newly joined member
    this.send(ws, { type: "room-peers", videoId, peers: existingPeers });

    // Notify existing peers
    const joinedMsg: ServerWsMessage = {
      type: "peer-joined",
      videoId,
      peer: { peerId, isSeeder },
    };
    for (const m of room.values()) {
      if (m.peerId !== peerId) {
        this.send(m.ws, joinedMsg);
      }
    }

    this.broadcastStats(videoId);
  }

  private updateRole(
    ws: ServerWebSocket<WsConnectionData>,
    videoId: string,
    isSeeder: boolean,
  ): void {
    const peerId = ws.data.rooms.get(videoId);
    if (!peerId) return;
    const room = this.rooms.get(videoId);
    if (!room) return;
    const member = room.get(peerId);
    if (!member || member.isSeeder === isSeeder) return;

    member.isSeeder = isSeeder;
    const updateMsg: ServerWsMessage = {
      type: "peer-updated",
      videoId,
      peer: { peerId, isSeeder },
    };
    for (const m of room.values()) {
      if (m.peerId !== peerId) {
        this.send(m.ws, updateMsg);
      }
    }
    this.broadcastStats(videoId);
  }

  private leaveRoom(ws: ServerWebSocket<WsConnectionData>, videoId: string): void {
    const peerId = ws.data.rooms.get(videoId);
    if (!peerId) return;
    ws.data.rooms.delete(videoId);

    const room = this.rooms.get(videoId);
    if (!room) return;
    room.delete(peerId);

    if (room.size === 0) {
      this.rooms.delete(videoId);
    } else {
      const leftMsg: ServerWsMessage = { type: "peer-left", videoId, peerId };
      for (const m of room.values()) {
        this.send(m.ws, leftMsg);
      }
    }

    this.broadcastStats(videoId);
  }

  private relaySignal(
    ws: ServerWebSocket<WsConnectionData>,
    videoId: string,
    targetPeerId: string,
    data: Extract<ClientWsMessage, { type: "signal" }>["data"],
  ): void {
    const fromPeerId = ws.data.rooms.get(videoId);
    if (!fromPeerId) return;

    const room = this.rooms.get(videoId);
    const target = room?.get(targetPeerId);
    if (!target) return;

    this.send(target.ws, {
      type: "signal",
      videoId,
      fromPeerId,
      data,
    });
  }

  handleDisconnect(ws: ServerWebSocket<WsConnectionData>): void {
    this.gallerySubscribers.delete(ws);
    const joinedVideos = Array.from(ws.data.rooms.keys());
    for (const videoId of joinedVideos) {
      this.leaveRoom(ws, videoId);
    }
  }
}
