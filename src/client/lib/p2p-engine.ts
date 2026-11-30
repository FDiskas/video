import {
  Bitfield,
  type DecodedSwarmMessage,
  MAX_SUBFRAME_BYTES,
  OpCode,
  decodeSwarmMessage,
  encodeBitfield,
  encodeChatFrame,
  encodePieceControl,
  encodePieceFrame,
  encodePieceRequest,
} from "../../shared/protocol";
import { TokenBucket } from "../../shared/token-bucket";
import type { ChatMessage, ServerWsMessage, SignalPayload } from "../../shared/types";
import { isValidPieceLayout, wirePieceLength } from "../../shared/video-limits";
import {
  type EncryptionContext,
  decryptChatText,
  decryptPiece,
  deriveRoomToken,
  encryptChatText,
  encryptPiece,
  randomBytes,
  toBase64Url,
} from "./crypto";
import { createPeerConnectionConfig } from "./network-privacy";
import { OpfsPieceStore } from "./opfs";
import { matchesPieceHash } from "./piece-hashes";
import { PieceRequestPlanner, type PlannerPeer } from "./piece-request-planner";
import { PieceUploadQueue, type UploadJob } from "./piece-upload-queue";
import { type StreamRangeProvider, registerVideoStream, unregisterVideoStream } from "./sw-bridge";
import { trackerWs } from "./ws-client";

export interface SwarmTelemetry {
  videoId: string;
  isLocalSeeder: boolean;
  seedingEnabled: boolean;
  trackerSeeders: number;
  trackerPeers: number;
  connectedPeers: number;
  downloadSpeed: number;
  uploadSpeed: number;
  completedPieces: number;
  pieceCount: number;
  cachedBytes: number;
  /** Downsampled array (max 120 buckets) of 0..1 completion ratio for piece-map rendering */
  pieceMap: number[];
}

interface IncomingPiece {
  totalLength: number;
  received: number;
  buffer: Uint8Array;
}

interface PeerConnectionEntry {
  peerId: string;
  role: PeerRole;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  bitfield: Bitfield;
  /** Pieces the peer asked this client for. */
  uploads: PieceUploadQueue;
  uploading: boolean;
  /** Last time the peer sent a piece frame, or started to owe this client a piece. */
  lastPieceActivityAt: number;
  incoming: Map<number, IncomingPiece>;
  chatBudget: TokenBucket;
  /** ICE candidates that came before the remote description. */
  pendingCandidates: RTCIceCandidateInit[];
  /** Drops the connection if the data channel does not open in time. */
  connectTimer: ReturnType<typeof setTimeout> | null;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

/** The side with the lower peer id makes the offer, so both sides never offer at once. */
type PeerRole = "offerer" | "answerer";

function clearTimer(timer: ReturnType<typeof setTimeout> | null): void {
  if (timer) clearTimeout(timer);
}

interface PendingPieceWaiter {
  resolve: (data: Uint8Array) => void;
  reject: (err: Error) => void;
  /** Stops the timeout and the abort listener. */
  dispose: () => void;
}

function isOpenPeer(entry: PeerConnectionEntry): boolean {
  return !entry.closed && entry.dc?.readyState === "open";
}

function toPlannerPeer(entry: PeerConnectionEntry): PlannerPeer {
  return { peerId: entry.peerId, hasPiece: (pieceIndex) => entry.bitfield.has(pieceIndex) };
}

function pieceRange(firstPiece: number, lastPiece: number): number[] {
  return Array.from({ length: Math.max(0, lastPiece - firstPiece + 1) }, (_, i) => firstPiece + i);
}

type PieceFrame = Extract<DecodedSwarmMessage, { op: typeof OpCode.PIECE_FRAME }>;

const MAX_IN_FLIGHT_PER_PEER = 4;
const MAX_UPLOAD_QUEUE_PER_PEER = 8;
const PIECE_MAP_BUCKETS = 96;
const PIECE_WAIT_TIMEOUT_MS = 55_000;
/** A peer that owes pieces but sent no frame for this long is asked again from scratch. */
const STALLED_PEER_MS = 15_000;
const PREFETCH_AHEAD_BYTES = 8 * 1024 * 1024;
const MIN_PREFETCH_PIECES = 2;
const MAX_CHAT_TEXT_LENGTH = 800;
const MAX_NICKNAME_LENGTH = 32;
const MAX_CHAT_PAYLOAD_LENGTH = 8 * 1024;
const CHAT_HISTORY_SIZE = 200;
const CHAT_BURST = 5;
const CHAT_MESSAGES_PER_SECOND = 1;
const SEND_BUFFER_HIGH_BYTES = 512 * 1024;
const SEND_BUFFER_LOW_BYTES = 128 * 1024;
const BACKPRESSURE_WAIT_MS = 500;
const CONNECT_TIMEOUT_MS = 20_000;
const DISCONNECT_GRACE_MS = 6000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

export class VideoSwarmSession {
  readonly videoId: string;
  readonly fileSize: number;
  readonly pieceSize: number;
  readonly pieceCount: number;
  readonly fileName: string;
  readonly mimeType: string;

  /** The id the tracker gave this client in the room; it may differ from the requested one. */
  private localPeerId: string;
  private encryption: EncryptionContext | null;
  private roomToken: string | null = null;
  private localFile: File | null;
  private readonly pieceHashes: Uint8Array | null;
  private readonly verifiedPieces = new Set<number>();
  private readonly bannedPeers = new Set<string>();
  private readonly opfs: OpfsPieceStore;
  private readonly bitfield: Bitfield;
  private readonly peers = new Map<string, PeerConnectionEntry>();
  private readonly pendingPeers = new Map<string, Promise<PeerConnectionEntry | null>>();
  private readonly signalQueues = new Map<string, Promise<void>>();
  /** Peers the tracker lists in the room; only these get a new connection after a failure. */
  private readonly roomPeerIds = new Set<string>();
  private readonly reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly reconnectAttempts = new Map<string, number>();
  private readonly waiters = new Map<number, PendingPieceWaiter[]>();
  private readonly prefetchPieces: number;
  private readonly planner: PieceRequestPlanner;
  private readonly listeners = new Set<() => void>();
  private readonly chatListeners = new Set<(messages: ChatMessage[]) => void>();
  private chatMessages: ChatMessage[] = [];
  private chatSequence = 0;

  private seedingEnabled = true;
  private trackerSeeders = 0;
  private trackerPeers = 0;
  private bytesDownWindow = 0;
  private bytesUpWindow = 0;
  private downloadSpeed = 0;
  private uploadSpeed = 0;
  private streamUrl: string | null = null;
  private streamProvider: StreamRangeProvider | null = null;
  private readonly lifetime = new AbortController();

  private unsubWs: (() => void) | null = null;
  private unsubWsOpen: (() => void) | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: {
    videoId: string;
    fileSize: number;
    pieceSize: number;
    pieceCount: number;
    fileName: string;
    mimeType: string;
    encryption?: EncryptionContext | null;
    localFile?: File | null;
    /** SHA-256 per piece; null only for videos published before hashes existed. */
    pieceHashes?: Uint8Array | null;
  }) {
    if (!isValidPieceLayout(opts)) throw new Error("Invalid piece layout");
    this.videoId = opts.videoId;
    this.localPeerId = `p_${toBase64Url(randomBytes(8))}`;
    this.fileSize = opts.fileSize;
    this.pieceSize = opts.pieceSize;
    this.pieceCount = opts.pieceCount;
    this.fileName = opts.fileName;
    this.mimeType = opts.mimeType || "video/mp4";
    this.encryption = opts.encryption ?? null;
    this.localFile = opts.localFile ?? null;
    this.pieceHashes = opts.pieceHashes ?? null;
    this.opfs = new OpfsPieceStore(opts.videoId);
    this.bitfield = this.localFile ? Bitfield.full(opts.pieceCount) : new Bitfield(opts.pieceCount);
    this.prefetchPieces = Math.max(
      MIN_PREFETCH_PIECES,
      Math.ceil(PREFETCH_AHEAD_BYTES / opts.pieceSize),
    );
    this.planner = new PieceRequestPlanner({
      maxInFlightPerPeer: MAX_IN_FLIGHT_PER_PEER,
      maxQueuedPrefetch: this.prefetchPieces * 2,
    });
  }

  get isLocalSeeder(): boolean {
    return Boolean(this.localFile);
  }

  /** True while this session holds every piece and shares them, so it may outlive the watch page. */
  get seedsInBackground(): boolean {
    return this.seedingEnabled && this.bitfield.isComplete;
  }

  get isEncrypted(): boolean {
    return Boolean(this.encryption);
  }

  get currentStreamUrl(): string | null {
    return this.streamUrl;
  }

  private get destroyed(): boolean {
    return this.lifetime.signal.aborted;
  }

  /** Every step after an await checks `destroyed`: the session can end while it starts. */
  async start(): Promise<string | null> {
    if (!this.localFile) {
      const cached = await this.opfs.init();
      for (const idx of cached) {
        this.bitfield.set(idx);
      }
    }
    await this.refreshRoomToken();
    if (this.destroyed) return null;

    const provider: StreamRangeProvider = {
      fileSize: this.fileSize,
      mimeType: this.mimeType,
      fileName: this.fileName,
      readRange: (start, end, signal) => this.readRange(start, end, signal),
      lifetime: this.lifetime.signal,
    };
    this.streamUrl = await registerVideoStream(this.videoId, provider);
    if (this.destroyed) return null;
    this.streamProvider = provider;

    this.unsubWs = trackerWs.subscribe((msg) => this.handleWsMessage(msg));
    // A closed socket announces on open; announcing now too would join the room twice.
    this.unsubWsOpen = trackerWs.onOpen(() => this.announceJoin());
    if (trackerWs.isOpen) this.announceJoin();

    this.statsTimer = setInterval(() => {
      this.downloadSpeed = this.bytesDownWindow;
      this.uploadSpeed = this.bytesUpWindow;
      this.bytesDownWindow = 0;
      this.bytesUpWindow = 0;
      this.restartStalledRequests();
      this.emit();
    }, 1000);

    this.emit();
    return this.streamUrl;
  }

  attachLocalFile(file: File): void {
    this.localFile = file;
    for (let i = 0; i < this.pieceCount; i++) {
      this.bitfield.set(i);
    }
    this.seedingEnabled = true;
    trackerWs.send({ type: "update-role", videoId: this.videoId, isSeeder: true });
    this.broadcastBitfield();
    for (const pieceIndex of Array.from(this.waiters.keys())) {
      void this.readPiecePlaintext(pieceIndex).then((plain) => {
        if (plain) this.resolveWaiters(pieceIndex, plain);
      });
    }
    this.emit();
  }

  setEncryption(ctx: EncryptionContext): void {
    this.encryption = ctx;
    void this.refreshRoomToken().then(() => {
      if (!this.destroyed) this.announceJoin();
    });
  }

  private async refreshRoomToken(): Promise<void> {
    this.roomToken = this.encryption
      ? await deriveRoomToken(this.encryption.key, toBase64Url(this.encryption.salt))
      : null;
  }

  /** While off, requests get CANCEL and peers forget our pieces; turning on tells them again. */
  setSeedingEnabled(enabled: boolean): void {
    this.seedingEnabled = enabled;
    const announceSeeder = enabled && (Boolean(this.localFile) || this.bitfield.isComplete);
    trackerWs.send({ type: "update-role", videoId: this.videoId, isSeeder: announceSeeder });
    if (enabled) this.broadcastBitfield();
    this.emit();
  }

  private broadcastBitfield(): void {
    const frame = encodeBitfield(this.bitfield.bytes);
    for (const peer of this.peers.values()) {
      this.safeSend(peer, frame);
    }
  }

  async clearOpfsCache(): Promise<void> {
    if (this.localFile) return;
    await this.opfs.clear();
    for (let i = 0; i < this.pieceCount; i++) {
      this.bitfield.clear(i);
    }
    this.verifiedPieces.clear();
    trackerWs.send({ type: "update-role", videoId: this.videoId, isSeeder: false });
    this.emit();
  }

  getTelemetry(): SwarmTelemetry {
    let connected = 0;
    for (const peer of this.peers.values()) {
      if (peer.dc?.readyState === "open") connected++;
    }
    return {
      videoId: this.videoId,
      isLocalSeeder: Boolean(this.localFile),
      seedingEnabled: this.seedingEnabled,
      trackerSeeders: this.trackerSeeders,
      trackerPeers: this.trackerPeers,
      connectedPeers: connected,
      downloadSpeed: this.downloadSpeed,
      uploadSpeed: this.uploadSpeed,
      completedPieces: this.bitfield.completedCount,
      pieceCount: this.pieceCount,
      cachedBytes: this.localFile ? this.fileSize : this.opfs.totalCachedBytes,
      pieceMap: this.buildPieceMap(),
    };
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  subscribeChat(cb: (messages: ChatMessage[]) => void): () => void {
    this.chatListeners.add(cb);
    cb(this.chatMessages);
    return () => this.chatListeners.delete(cb);
  }

  async sendChat(nickname: string, text: string): Promise<void> {
    const clean = text.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
    if (!clean) return;

    const msg: ChatMessage = {
      id: this.nextChatId(this.localPeerId),
      peerId: this.localPeerId,
      nickname: nickname.trim().slice(0, MAX_NICKNAME_LENGTH) || "Peer",
      text: clean,
      timestamp: Date.now(),
    };

    const rawJson = JSON.stringify(msg);
    const wirePayload = this.encryption
      ? await encryptChatText(this.encryption.key, rawJson)
      : rawJson;
    const frame = encodeChatFrame(wirePayload);

    for (const peer of this.peers.values()) {
      this.safeSend(peer, frame);
    }

    this.pushChatMessage({ ...msg, isSelf: true });
  }

  private nextChatId(peerId: string): string {
    this.chatSequence += 1;
    return `${peerId}-${this.chatSequence}`;
  }

  private pushChatMessage(msg: ChatMessage): void {
    this.chatMessages = [...this.chatMessages.slice(-(CHAT_HISTORY_SIZE - 1)), msg];
    for (const cb of this.chatListeners) {
      cb(this.chatMessages);
    }
  }

  /**
   * Streams decrypted bytes directly to disk using File System Access API when available,
   * or falls back to Service Worker attachment download for zero-RAM huge file downloads.
   */
  async downloadFullFile(onProgress?: (percent: number) => void): Promise<void> {
    const savePicker = (
      window as Window & {
        showSaveFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle>;
      }
    ).showSaveFilePicker;

    if (savePicker) {
      const handle = await savePicker({ suggestedName: this.fileName });
      const writable = await handle.createWritable();
      try {
        for (let i = 0; i < this.pieceCount; i++) {
          const plain = await this.getPiece(i);
          const copy = new Uint8Array(plain.byteLength);
          copy.set(plain);
          await writable.write(copy);
          onProgress?.(Math.round(((i + 1) / this.pieceCount) * 100));
        }
        await writable.close();
      } catch (err) {
        await writable.abort();
        throw err;
      }
      return;
    }

    const url = `/stream/${encodeURIComponent(this.videoId)}?download=1`;
    const a = document.createElement("a");
    a.href = url;
    a.download = this.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /**
   * Reads the byte range [start..end] (inclusive) for the Service Worker `<video>` stream.
   * The pieces of the range are urgent; the pieces after it are prefetched.
   * An aborted signal stops the wait, and the pieces drop to prefetch priority.
   */
  async readRange(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const clampedEnd = Math.min(end, this.fileSize - 1);
    const totalLen = clampedEnd - start + 1;
    if (totalLen <= 0) return new Uint8Array(0);

    if (this.localFile) {
      const buf = await this.localFile.slice(start, clampedEnd + 1).arrayBuffer();
      return new Uint8Array(buf);
    }

    const firstPiece = Math.floor(start / this.pieceSize);
    const lastPiece = Math.floor(clampedEnd / this.pieceSize);
    this.wantPlaybackWindow(firstPiece, lastPiece);

    const pieceIndexes = pieceRange(firstPiece, lastPiece);
    const pieces = await this.getPieces(pieceIndexes, signal);

    const out = new Uint8Array(totalLen);
    let outOffset = 0;
    pieces.forEach((piecePlain, i) => {
      const pieceStartByte = pieceIndexes[i] * this.pieceSize;
      const sliceStart = Math.max(0, start - pieceStartByte);
      const sliceEnd = Math.min(piecePlain.byteLength, clampedEnd - pieceStartByte + 1);
      const slice = piecePlain.subarray(sliceStart, sliceEnd);
      out.set(slice, outOffset);
      outOffset += slice.byteLength;
    });
    return out;
  }

  /** Waits for all pieces at once; when one fails, the others stop waiting too. */
  private async getPieces(pieceIndexes: number[], signal?: AbortSignal): Promise<Uint8Array[]> {
    const scope = new AbortController();
    const forwardAbort = () => scope.abort(signal?.reason);
    signal?.addEventListener("abort", forwardAbort, { once: true });
    try {
      return await Promise.all(pieceIndexes.map((p) => this.getPiece(p, scope.signal)));
    } catch (err) {
      scope.abort(err);
      throw err;
    } finally {
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  /** The needed pieces go into the plan before the prefetch pieces, so they get the slots. */
  private wantPlaybackWindow(firstPiece: number, lastPiece: number): void {
    const lastPrefetch = Math.min(lastPiece + this.prefetchPieces, this.pieceCount - 1);
    this.planner.want(this.missingPieces(firstPiece, lastPiece), "urgent");
    this.planner.want(this.missingPieces(lastPiece + 1, lastPrefetch), "prefetch");
    this.pumpRequests();
  }

  private missingPieces(firstPiece: number, lastPiece: number): number[] {
    return pieceRange(firstPiece, lastPiece).filter((p) => !this.bitfield.has(p));
  }

  private async getPiece(pieceIndex: number, signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted();
    const local = await this.readPiecePlaintext(pieceIndex);
    if (local) return local;

    if (!this.planner.isUrgent(pieceIndex)) {
      this.planner.want([pieceIndex], "urgent");
      this.pumpRequests();
    }
    return this.waitForPiece(pieceIndex, signal);
  }

  private waitForPiece(pieceIndex: number, signal?: AbortSignal): Promise<Uint8Array> {
    const arrival = new Promise<Uint8Array>((resolve, reject) => {
      const stop = (error: unknown) => {
        this.removeWaiter(pieceIndex, waiter);
        reject(error);
      };
      const onAbort = () => stop(signal?.reason);
      const timer = setTimeout(
        () => stop(new Error(`Timed out waiting for piece ${pieceIndex}`)),
        PIECE_WAIT_TIMEOUT_MS,
      );
      const waiter: PendingPieceWaiter = {
        resolve,
        reject,
        dispose: () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.set(pieceIndex, [...(this.waiters.get(pieceIndex) ?? []), waiter]);
    });

    // The piece may have landed while the cache was read; then no arrival would follow.
    if (this.bitfield.has(pieceIndex)) {
      void this.readPiecePlaintext(pieceIndex).then((plain) => {
        if (plain) this.resolveWaiters(pieceIndex, plain);
      });
    }
    return arrival;
  }

  private removeWaiter(pieceIndex: number, waiter: PendingPieceWaiter): void {
    waiter.dispose();
    const rest = (this.waiters.get(pieceIndex) ?? []).filter((w) => w !== waiter);
    if (rest.length > 0) {
      this.waiters.set(pieceIndex, rest);
      return;
    }
    this.waiters.delete(pieceIndex);
    this.planner.demote(pieceIndex);
  }

  private async isWireValid(pieceIndex: number, wire: Uint8Array): Promise<boolean> {
    if (!this.pieceHashes) return true;
    return matchesPieceHash(this.pieceHashes, pieceIndex, wire);
  }

  /** Reads a cached piece and checks it once per session, so a bad cached piece is never served. */
  private async readVerifiedWire(pieceIndex: number): Promise<Uint8Array | null> {
    if (!this.bitfield.has(pieceIndex)) return null;
    const wire = await this.opfs.readPiece(pieceIndex);
    if (!wire) {
      this.bitfield.clear(pieceIndex);
      return null;
    }
    if (!this.verifiedPieces.has(pieceIndex)) {
      if (!(await this.isWireValid(pieceIndex, wire))) {
        console.warn(`[swarm] ${this.videoId}: cached piece ${pieceIndex} failed its hash check`);
        await this.opfs.removePiece(pieceIndex);
        this.bitfield.clear(pieceIndex);
        return null;
      }
      this.verifiedPieces.add(pieceIndex);
    }
    return wire;
  }

  private async readPiecePlaintext(pieceIndex: number): Promise<Uint8Array | null> {
    if (this.localFile) {
      const start = pieceIndex * this.pieceSize;
      const end = Math.min(start + this.pieceSize, this.fileSize);
      const buf = await this.localFile.slice(start, end).arrayBuffer();
      return new Uint8Array(buf);
    }

    const wire = await this.readVerifiedWire(pieceIndex);
    if (!wire) return null;
    if (this.encryption) {
      return decryptPiece(this.encryption.key, this.encryption.salt, pieceIndex, wire);
    }
    return wire;
  }

  private async readPieceWireBytes(pieceIndex: number): Promise<Uint8Array | null> {
    if (this.localFile) {
      const plain = await this.readPiecePlaintext(pieceIndex);
      if (!plain) return null;
      if (this.encryption) {
        return encryptPiece(this.encryption.key, this.encryption.salt, pieceIndex, plain);
      }
      return plain;
    }
    return this.readVerifiedWire(pieceIndex);
  }

  private pumpRequests(): void {
    if (this.destroyed || this.localFile) return;

    const openPeers = Array.from(this.peers.values()).filter(isOpenPeer);
    if (openPeers.length === 0) return;

    const idlePeerIds = new Set(
      openPeers.filter((p) => !this.planner.hasRequestsTo(p.peerId)).map((p) => p.peerId),
    );
    const plan = this.planner.plan(openPeers.map(toPlannerPeer));

    for (const { pieceIndex, peerId } of plan.cancels) {
      const entry = this.peers.get(peerId);
      if (!entry) continue;
      entry.incoming.delete(pieceIndex);
      this.safeSend(entry, encodePieceControl(OpCode.CANCEL, pieceIndex));
    }
    const now = Date.now();
    for (const { pieceIndex, peerId, urgent } of plan.requests) {
      const entry = this.peers.get(peerId);
      if (!entry) continue;
      if (idlePeerIds.has(peerId)) entry.lastPieceActivityAt = now;
      this.safeSend(entry, encodePieceRequest(pieceIndex, urgent));
    }
  }

  /** A stalled peer gets CANCEL for what it owes; the next plan asks again, maybe another peer. */
  private restartStalledRequests(): void {
    const now = Date.now();
    for (const entry of this.peers.values()) {
      const stalled = now - entry.lastPieceActivityAt > STALLED_PEER_MS;
      if (!stalled || !this.planner.hasRequestsTo(entry.peerId)) continue;
      for (const pieceIndex of this.planner.releasePeer(entry.peerId)) {
        entry.incoming.delete(pieceIndex);
        this.safeSend(entry, encodePieceControl(OpCode.CANCEL, pieceIndex));
      }
      entry.lastPieceActivityAt = now;
    }
    this.pumpRequests();
  }

  private resolveWaiters(pieceIndex: number, plain: Uint8Array): void {
    const list = this.waiters.get(pieceIndex);
    if (!list) return;
    this.waiters.delete(pieceIndex);
    for (const w of list) {
      w.dispose();
      w.resolve(plain);
    }
  }

  private announceJoin(): void {
    const isSeeder = this.seedingEnabled && (Boolean(this.localFile) || this.bitfield.isComplete);
    trackerWs.send({
      type: "join-room",
      videoId: this.videoId,
      peerId: this.localPeerId,
      isSeeder,
      ...(this.roomToken ? { roomToken: this.roomToken } : {}),
    });
  }

  private handleWsMessage(msg: ServerWsMessage): void {
    if (this.destroyed) return;

    if (msg.type === "video-stats" && msg.videoId === this.videoId) {
      this.trackerSeeders = msg.seeders;
      this.trackerPeers = msg.peers;
      this.emit();
      return;
    }

    if ("videoId" in msg && msg.videoId !== this.videoId) return;

    switch (msg.type) {
      case "room-peers":
        this.localPeerId = msg.selfPeerId;
        this.roomPeerIds.clear();
        for (const p of msg.peers) {
          this.roomPeerIds.add(p.peerId);
          void this.ensurePeerConnection(p.peerId);
        }
        return;

      case "peer-joined":
        this.roomPeerIds.add(msg.peer.peerId);
        void this.ensurePeerConnection(msg.peer.peerId);
        return;

      case "peer-left":
        this.handlePeerLeft(msg.peerId);
        return;

      case "signal":
        this.handleSignal(msg.fromPeerId, msg.data);
        return;

      case "error":
        console.warn(`[swarm] ${this.videoId}: tracker refused (${msg.code})`);
        return;
    }
  }

  /**
   * The tracker also reports "left" when only the peer's tracker socket dropped, so an open
   * data channel stays; it closes by itself if the peer is really gone.
   */
  private handlePeerLeft(remotePeerId: string): void {
    this.roomPeerIds.delete(remotePeerId);
    this.cancelReconnect(remotePeerId);
    const entry = this.peers.get(remotePeerId);
    if (entry && !isOpenPeer(entry)) this.removePeer(remotePeerId);
  }

  private mayConnectTo(remotePeerId: string): boolean {
    return (
      !this.destroyed && !this.bannedPeers.has(remotePeerId) && remotePeerId !== this.localPeerId
    );
  }

  /**
   * One connection per peer, also while the ICE config is still loading: concurrent callers
   * (room list, offer, ICE candidates) share the same pending creation.
   */
  private ensurePeerConnection(remotePeerId: string): Promise<PeerConnectionEntry | null> {
    if (!this.mayConnectTo(remotePeerId)) return Promise.resolve(null);
    const existing = this.peers.get(remotePeerId);
    if (existing) return Promise.resolve(existing);
    const pending = this.pendingPeers.get(remotePeerId);
    if (pending) return pending;

    return this.startPeerConnection(
      remotePeerId,
      this.localPeerId < remotePeerId ? "offerer" : "answerer",
    );
  }

  private startPeerConnection(
    remotePeerId: string,
    role: PeerRole,
  ): Promise<PeerConnectionEntry | null> {
    const creation = this.createPeerConnection(remotePeerId, role).finally(() => {
      if (this.pendingPeers.get(remotePeerId) === creation) this.pendingPeers.delete(remotePeerId);
    });
    this.pendingPeers.set(remotePeerId, creation);
    return creation;
  }

  private async createPeerConnection(
    remotePeerId: string,
    role: PeerRole,
  ): Promise<PeerConnectionEntry | null> {
    const config = await createPeerConnectionConfig();
    if (!this.mayConnectTo(remotePeerId)) return null;

    const pc = new RTCPeerConnection(config);
    const entry: PeerConnectionEntry = {
      peerId: remotePeerId,
      role,
      pc,
      dc: null,
      bitfield: new Bitfield(this.pieceCount),
      uploads: new PieceUploadQueue(MAX_UPLOAD_QUEUE_PER_PEER),
      uploading: false,
      lastPieceActivityAt: Date.now(),
      incoming: new Map(),
      chatBudget: new TokenBucket(CHAT_BURST, CHAT_MESSAGES_PER_SECOND),
      pendingCandidates: [],
      connectTimer: setTimeout(() => this.dropPeer(entry), CONNECT_TIMEOUT_MS),
      disconnectTimer: null,
      closed: false,
    };
    this.peers.set(remotePeerId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal(remotePeerId, { kind: "ice", candidate: ev.candidate.toJSON() });
      }
    };
    pc.onconnectionstatechange = () => this.handleConnectionState(entry);
    pc.ondatachannel = (ev) => this.setupDataChannel(entry, ev.channel);

    if (role === "offerer") {
      this.setupDataChannel(entry, pc.createDataChannel("swarm", { ordered: true }));
      this.enqueueSignalTask(remotePeerId, () => this.sendOffer(entry));
    }
    return entry;
  }

  private async sendOffer(entry: PeerConnectionEntry): Promise<void> {
    const untouched = entry.pc.signalingState === "stable" && !entry.pc.remoteDescription;
    if (this.peers.get(entry.peerId) !== entry || !untouched) return;
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    this.sendSignal(entry.peerId, { kind: "offer", sdp: offer });
  }

  private sendSignal(targetPeerId: string, data: SignalPayload): void {
    trackerWs.send({ type: "signal", videoId: this.videoId, targetPeerId, data });
  }

  /**
   * Signals of one peer run one after another: an ICE candidate must not race the offer
   * that it belongs to. Each task finds the current connection when it runs.
   */
  private enqueueSignalTask(remotePeerId: string, task: () => Promise<void>): void {
    const previous = this.signalQueues.get(remotePeerId) ?? Promise.resolve();
    const next = previous.then(task).catch((err: unknown) => {
      console.warn(`[swarm] ${this.videoId}: signaling with ${remotePeerId} failed`, err);
    });
    this.signalQueues.set(remotePeerId, next);
    void next.finally(() => {
      if (this.signalQueues.get(remotePeerId) === next) this.signalQueues.delete(remotePeerId);
    });
  }

  private handleSignal(fromPeerId: string, data: SignalPayload): void {
    this.enqueueSignalTask(fromPeerId, async () => {
      switch (data.kind) {
        case "offer":
          await this.acceptOffer(fromPeerId, data.sdp);
          return;
        case "answer":
          await this.acceptAnswer(fromPeerId, data.sdp);
          return;
        case "ice":
          await this.acceptCandidate(fromPeerId, data.candidate);
          return;
      }
    });
  }

  /**
   * An offer to a connection that is not a fresh answerer means the peer started over, or
   * both sides offered; this side then gives way and answers on a new connection.
   */
  private async acceptOffer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    let entry = await this.ensurePeerConnection(fromPeerId);
    const freshAnswerer =
      entry?.role === "answerer" &&
      entry.pc.signalingState === "stable" &&
      !entry.pc.remoteDescription;
    if (entry && !freshAnswerer) {
      this.removePeer(fromPeerId);
      entry = await this.startPeerConnection(fromPeerId, "answerer");
    }
    if (!entry) return;

    await entry.pc.setRemoteDescription(sdp);
    await this.flushPendingCandidates(entry);
    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    this.sendSignal(fromPeerId, { kind: "answer", sdp: answer });
  }

  private async acceptAnswer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const entry = this.peers.get(fromPeerId);
    if (entry?.pc.signalingState !== "have-local-offer") return;
    await entry.pc.setRemoteDescription(sdp);
    await this.flushPendingCandidates(entry);
  }

  /** Candidates that come before the remote description wait; adding them now would fail. */
  private async acceptCandidate(fromPeerId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const entry = await this.ensurePeerConnection(fromPeerId);
    if (!entry) return;
    if (!entry.pc.remoteDescription) {
      entry.pendingCandidates.push(candidate);
      return;
    }
    await this.addCandidate(entry, candidate);
  }

  private async flushPendingCandidates(entry: PeerConnectionEntry): Promise<void> {
    const candidates = entry.pendingCandidates.splice(0);
    for (const candidate of candidates) {
      await this.addCandidate(entry, candidate);
    }
  }

  /** A candidate of an earlier connection of the same peer is refused; that is harmless. */
  private async addCandidate(
    entry: PeerConnectionEntry,
    candidate: RTCIceCandidateInit,
  ): Promise<void> {
    try {
      await entry.pc.addIceCandidate(candidate);
    } catch {
      // stale candidate
    }
  }

  /** "disconnected" often heals by itself, so the peer gets a grace period first. */
  private handleConnectionState(entry: PeerConnectionEntry): void {
    switch (entry.pc.connectionState) {
      case "connected":
        clearTimer(entry.disconnectTimer);
        entry.disconnectTimer = null;
        return;
      case "disconnected":
        entry.disconnectTimer ??= setTimeout(() => this.dropPeer(entry), DISCONNECT_GRACE_MS);
        return;
      case "failed":
      case "closed":
        this.dropPeer(entry);
        return;
    }
  }

  /** Closes a broken connection and tries again later while the peer is still in the room. */
  private dropPeer(entry: PeerConnectionEntry): void {
    if (this.peers.get(entry.peerId) !== entry) return;
    this.removePeer(entry.peerId);
    this.scheduleReconnect(entry.peerId);
  }

  private scheduleReconnect(remotePeerId: string): void {
    if (!this.mayConnectTo(remotePeerId) || this.reconnectTimers.has(remotePeerId)) return;
    if (!this.roomPeerIds.has(remotePeerId)) return;

    const attempt = (this.reconnectAttempts.get(remotePeerId) ?? 0) + 1;
    this.reconnectAttempts.set(remotePeerId, attempt);
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** (attempt - 1), RECONNECT_MAX_MS);
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(remotePeerId);
      if (this.roomPeerIds.has(remotePeerId)) void this.ensurePeerConnection(remotePeerId);
    }, delay);
    this.reconnectTimers.set(remotePeerId, timer);
  }

  private cancelReconnect(remotePeerId: string): void {
    clearTimer(this.reconnectTimers.get(remotePeerId) ?? null);
    this.reconnectTimers.delete(remotePeerId);
    this.reconnectAttempts.delete(remotePeerId);
  }

  private setupDataChannel(entry: PeerConnectionEntry, dc: RTCDataChannel): void {
    entry.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = SEND_BUFFER_LOW_BYTES;

    dc.onopen = () => {
      clearTimer(entry.connectTimer);
      entry.connectTimer = null;
      this.reconnectAttempts.delete(entry.peerId);
      this.safeSend(entry, encodeBitfield(this.bitfield.bytes));
      this.pumpRequests();
      this.emit();
    };

    dc.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        void this.handleSwarmBinary(entry, ev.data);
      }
    };

    dc.onclose = () => this.dropPeer(entry);
  }

  private async handleSwarmBinary(entry: PeerConnectionEntry, data: ArrayBuffer): Promise<void> {
    const decoded = decodeSwarmMessage(data);
    if (!decoded) return;

    switch (decoded.op) {
      case OpCode.BITFIELD:
        entry.bitfield = new Bitfield(this.pieceCount, decoded.bitfield);
        this.pumpRequests();
        return;

      case OpCode.HAVE:
        entry.bitfield.set(decoded.pieceIndex);
        this.pumpRequests();
        return;

      case OpCode.REQUEST:
        this.handlePieceRequest(entry, decoded.pieceIndex, decoded.urgent);
        return;

      case OpCode.CANCEL:
        this.handleCancel(entry, decoded.pieceIndex);
        return;

      case OpCode.PIECE_FRAME:
        await this.handleIncomingPieceFrame(entry, decoded);
        return;

      case OpCode.CHAT:
        await this.handleIncomingChat(entry, decoded.payload);
        return;
    }
  }

  /** Queues a bounded number of pieces per peer; a refused request gets CANCEL back at once. */
  private handlePieceRequest(
    entry: PeerConnectionEntry,
    pieceIndex: number,
    urgent: boolean,
  ): void {
    if (pieceIndex >= this.pieceCount) return;
    const admission = this.seedingEnabled ? entry.uploads.add(pieceIndex, urgent) : "rejected";
    if (admission === "rejected") {
      this.safeSend(entry, encodePieceControl(OpCode.CANCEL, pieceIndex));
      return;
    }
    void this.runUploads(entry);
  }

  /** CANCEL works both ways: the peer no longer wants our piece, or will not send its piece. */
  private handleCancel(entry: PeerConnectionEntry, pieceIndex: number): void {
    entry.uploads.remove(pieceIndex);
    if (!this.planner.isRequestedFrom(pieceIndex, entry.peerId)) return;
    entry.incoming.delete(pieceIndex);
    entry.bitfield.clear(pieceIndex);
    this.planner.release(pieceIndex);
    this.pumpRequests();
  }

  /** Sends one frame per step, always from the most important queued piece. */
  private async runUploads(entry: PeerConnectionEntry): Promise<void> {
    if (entry.uploading) return;
    entry.uploading = true;
    try {
      for (let job = entry.uploads.next(); job && isOpenPeer(entry); job = entry.uploads.next()) {
        await this.sendNextFrame(entry, job);
      }
    } finally {
      entry.uploading = false;
    }
  }

  private async sendNextFrame(entry: PeerConnectionEntry, job: UploadJob): Promise<void> {
    job.wire ??= await this.readPieceWireBytes(job.pieceIndex).catch(() => null);
    if (!entry.uploads.contains(job)) return;
    if (!job.wire) {
      entry.uploads.remove(job.pieceIndex);
      this.safeSend(entry, encodePieceControl(OpCode.CANCEL, job.pieceIndex));
      return;
    }

    const dc = entry.dc;
    if (!dc) return;
    await this.waitForSendBuffer(dc);
    if (!entry.uploads.contains(job)) return;

    const totalLength = job.wire.byteLength;
    const frameEnd = Math.min(job.offset + MAX_SUBFRAME_BYTES, totalLength);
    const chunk = job.wire.subarray(job.offset, frameEnd);
    this.safeSend(entry, encodePieceFrame(job.pieceIndex, totalLength, job.offset, chunk));
    this.bytesUpWindow += chunk.byteLength;
    job.offset = frameEnd;
    if (job.offset >= totalLength) entry.uploads.remove(job.pieceIndex);
  }

  private async waitForSendBuffer(dc: RTCDataChannel): Promise<void> {
    if (dc.bufferedAmount <= SEND_BUFFER_HIGH_BYTES) return;
    await new Promise<void>((resolve) => {
      const onLow = () => {
        dc.removeEventListener("bufferedamountlow", onLow);
        resolve();
      };
      dc.addEventListener("bufferedamountlow", onLow, { once: true });
      setTimeout(onLow, BACKPRESSURE_WAIT_MS);
    });
  }

  /**
   * Accepts frames only for a piece this client asked this peer for, with the exact expected
   * length and in order (the channel is ordered). Anything else is dropped before any buffer
   * is allocated, so a peer cannot fill memory with unsolicited data.
   */
  private async handleIncomingPieceFrame(
    entry: PeerConnectionEntry,
    frame: PieceFrame,
  ): Promise<void> {
    const { pieceIndex, totalLength, offset, chunk } = frame;
    if (!this.planner.isRequestedFrom(pieceIndex, entry.peerId)) return;
    if (totalLength !== wirePieceLength(this, pieceIndex, this.isEncrypted)) {
      this.banPeer(entry, `wrong length for piece ${pieceIndex}`);
      return;
    }

    let incoming = entry.incoming.get(pieceIndex);
    if (offset === 0) {
      incoming = { totalLength, received: 0, buffer: new Uint8Array(totalLength) };
      entry.incoming.set(pieceIndex, incoming);
    }
    const fits = chunk.byteLength > 0 && offset + chunk.byteLength <= totalLength;
    if (!incoming || offset !== incoming.received || !fits) {
      entry.incoming.delete(pieceIndex);
      return;
    }

    incoming.buffer.set(chunk, offset);
    incoming.received += chunk.byteLength;
    entry.lastPieceActivityAt = Date.now();
    this.bytesDownWindow += chunk.byteLength;
    if (incoming.received < totalLength) return;

    entry.incoming.delete(pieceIndex);
    await this.acceptPiece(entry, pieceIndex, incoming.buffer);
  }

  private async decodeWire(pieceIndex: number, wire: Uint8Array): Promise<Uint8Array | null> {
    if (!(await this.isWireValid(pieceIndex, wire))) return null;
    if (!this.encryption) return wire;
    try {
      return await decryptPiece(this.encryption.key, this.encryption.salt, pieceIndex, wire);
    } catch {
      return null;
    }
  }

  private async acceptPiece(
    entry: PeerConnectionEntry,
    pieceIndex: number,
    wire: Uint8Array,
  ): Promise<void> {
    // The piece stays "requested" until it is stored, so no plan asks for it twice meanwhile.
    const plainBytes = await this.decodeWire(pieceIndex, wire);
    if (!plainBytes) {
      this.banPeer(entry, `bad data for piece ${pieceIndex}`);
      return;
    }

    await this.opfs.writePiece(pieceIndex, wire);
    this.verifiedPieces.add(pieceIndex);
    const newlyCompleted = this.bitfield.set(pieceIndex);
    this.planner.complete(pieceIndex);
    if (newlyCompleted) {
      const haveFrame = encodePieceControl(OpCode.HAVE, pieceIndex);
      for (const peer of this.peers.values()) {
        if (peer.peerId !== entry.peerId) {
          this.safeSend(peer, haveFrame);
        }
      }
      if (this.seedingEnabled && this.bitfield.isComplete) {
        trackerWs.send({ type: "update-role", videoId: this.videoId, isSeeder: true });
      }
    }

    this.resolveWaiters(pieceIndex, plainBytes);
    this.pumpRequests();
    this.emit();
  }

  /** The sender is the connection, never the `peerId` written inside the message. */
  private async handleIncomingChat(entry: PeerConnectionEntry, payload: string): Promise<void> {
    if (payload.length > MAX_CHAT_PAYLOAD_LENGTH || !entry.chatBudget.take()) return;

    const rawJson = this.encryption ? await decryptChatText(this.encryption.key, payload) : payload;
    if (!rawJson) return;

    try {
      const parsed = JSON.parse(rawJson) as Partial<ChatMessage>;
      if (typeof parsed.text !== "string" || typeof parsed.nickname !== "string") return;
      const text = parsed.text.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
      if (!text) return;
      this.pushChatMessage({
        id: this.nextChatId(entry.peerId),
        peerId: entry.peerId,
        nickname: parsed.nickname.trim().slice(0, MAX_NICKNAME_LENGTH) || "Peer",
        text,
        timestamp: Date.now(),
        isSelf: false,
      });
    } catch {
      // ignore malformed chat payload
    }
  }

  private banPeer(entry: PeerConnectionEntry, reason: string): void {
    console.warn(`[swarm] ${this.videoId}: disconnected peer ${entry.peerId}: ${reason}`);
    this.bannedPeers.add(entry.peerId);
    this.removePeer(entry.peerId);
  }

  private safeSend(entry: PeerConnectionEntry, data: Uint8Array): void {
    const dc = entry.dc;
    if (!dc || dc.readyState !== "open") return;
    try {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      dc.send(copy);
    } catch {
      // channel closing
    }
  }

  private removePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    entry.closed = true;
    this.peers.delete(peerId);

    this.planner.releasePeer(peerId);
    entry.incoming.clear();
    entry.uploads.clear();
    entry.pendingCandidates = [];
    clearTimer(entry.connectTimer);
    clearTimer(entry.disconnectTimer);

    try {
      entry.dc?.close();
      entry.pc.close();
    } catch {
      // ignore
    }

    this.pumpRequests();
    this.emit();
  }

  private buildPieceMap(): number[] {
    if (this.pieceCount === 0) return [];
    const buckets = Math.min(PIECE_MAP_BUCKETS, this.pieceCount);
    const result = new Array<number>(buckets).fill(0);
    for (let b = 0; b < buckets; b++) {
      const start = Math.floor((b * this.pieceCount) / buckets);
      const end = Math.max(start + 1, Math.floor(((b + 1) * this.pieceCount) / buckets));
      let have = 0;
      for (let i = start; i < end; i++) {
        if (this.bitfield.has(i)) have++;
      }
      result[b] = have / (end - start);
    }
    return result;
  }

  private emit(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.lifetime.abort();
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.unsubWs?.();
    this.unsubWsOpen?.();
    trackerWs.send({ type: "leave-room", videoId: this.videoId });
    if (this.streamProvider) unregisterVideoStream(this.videoId, this.streamProvider);

    for (const peerId of Array.from(this.reconnectTimers.keys())) {
      this.cancelReconnect(peerId);
    }
    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
    for (const list of this.waiters.values()) {
      for (const w of list) {
        w.dispose();
        w.reject(new Error("Swarm session closed"));
      }
    }
    this.waiters.clear();
  }
}

/**
 * Global SwarmManager keeps active seeding sessions alive across SPA route transitions
 * so authors can browse the gallery while continuing to seed their videos.
 */
class SwarmManager {
  private readonly sessions = new Map<string, VideoSwarmSession>();
  private readonly listeners = new Set<() => void>();

  get(videoId: string): VideoSwarmSession | undefined {
    return this.sessions.get(videoId);
  }

  listActiveIds(): string[] {
    return Array.from(this.sessions.keys());
  }

  register(session: VideoSwarmSession): void {
    const prev = this.sessions.get(session.videoId);
    if (prev && prev !== session) {
      prev.destroy();
    }
    this.sessions.set(session.videoId, session);
    this.emit();
  }

  stop(videoId: string): void {
    const session = this.sessions.get(videoId);
    if (session) {
      session.destroy();
      this.sessions.delete(videoId);
      this.emit();
    }
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }
}

export const swarmManager = new SwarmManager();
