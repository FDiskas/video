import {
  Bitfield,
  MAX_SUBFRAME_BYTES,
  OpCode,
  decodeSwarmMessage,
  encodeBitfield,
  encodeChatFrame,
  encodePieceControl,
  encodePieceFrame,
} from "../../shared/protocol";
import type {
  ChatMessage,
  IceConfigResponse,
  ServerWsMessage,
  SignalPayload,
} from "../../shared/types";
import {
  decryptChatText,
  decryptPiece,
  encryptChatText,
  encryptPiece,
  randomBytes,
  toBase64Url,
} from "./crypto";
import { OpfsPieceStore } from "./opfs";
import { registerVideoStream, unregisterVideoStream } from "./sw-bridge";
import { trackerWs } from "./ws-client";

export interface EncryptionContext {
  key: CryptoKey;
  salt: Uint8Array;
}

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

interface PeerConnectionEntry {
  peerId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  bitfield: Bitfield;
  inFlightRequests: Set<number>;
  pendingIncoming: Map<number, { totalLength: number; received: number; buffer: Uint8Array }>;
  closed: boolean;
}

interface PendingPieceWaiter {
  resolve: (data: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_IN_FLIGHT_PER_PEER = 3;
const PIECE_MAP_BUCKETS = 96;

let cachedIceServers: RTCIceServer[] | null = null;

async function fetchIceServers(): Promise<RTCIceServer[]> {
  if (cachedIceServers) return cachedIceServers;
  try {
    const res = await fetch("/api/ice-config");
    const json = (await res.json()) as IceConfigResponse;
    cachedIceServers = json.iceServers;
    return cachedIceServers;
  } catch {
    return [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
  }
}

export class VideoSwarmSession {
  readonly videoId: string;
  readonly peerId: string;
  readonly fileSize: number;
  readonly pieceSize: number;
  readonly pieceCount: number;
  readonly fileName: string;
  readonly mimeType: string;

  private encryption: EncryptionContext | null;
  private localFile: File | null;
  private readonly opfs: OpfsPieceStore;
  private readonly bitfield: Bitfield;
  private readonly peers = new Map<string, PeerConnectionEntry>();
  private readonly waiters = new Map<number, PendingPieceWaiter[]>();
  private readonly requestedPieces = new Map<number, { peerId: string; startedAt: number }>();
  private readonly priorityQueue: number[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly chatListeners = new Set<(messages: ChatMessage[]) => void>();
  private chatMessages: ChatMessage[] = [];

  private seedingEnabled = true;
  private trackerSeeders = 0;
  private trackerPeers = 0;
  private bytesDownWindow = 0;
  private bytesUpWindow = 0;
  private downloadSpeed = 0;
  private uploadSpeed = 0;
  private streamUrl: string | null = null;
  private destroyed = false;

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
  }) {
    this.videoId = opts.videoId;
    this.peerId = `p_${toBase64Url(randomBytes(8))}`;
    this.fileSize = opts.fileSize;
    this.pieceSize = opts.pieceSize;
    this.pieceCount = opts.pieceCount;
    this.fileName = opts.fileName;
    this.mimeType = opts.mimeType || "video/mp4";
    this.encryption = opts.encryption ?? null;
    this.localFile = opts.localFile ?? null;
    this.opfs = new OpfsPieceStore(opts.videoId);
    this.bitfield = this.localFile ? Bitfield.full(opts.pieceCount) : new Bitfield(opts.pieceCount);
  }

  get isLocalSeeder(): boolean {
    return Boolean(this.localFile);
  }

  get isEncrypted(): boolean {
    return Boolean(this.encryption);
  }

  get currentStreamUrl(): string | null {
    return this.streamUrl;
  }

  get messages(): ChatMessage[] {
    return this.chatMessages;
  }

  async start(): Promise<string | null> {
    if (!this.localFile) {
      const cached = await this.opfs.init();
      for (const idx of cached) {
        this.bitfield.set(idx);
      }
    }

    this.streamUrl = await registerVideoStream(this.videoId, {
      fileSize: this.fileSize,
      mimeType: this.mimeType,
      fileName: this.fileName,
      readRange: (start, end) => this.readRange(start, end),
    });

    this.unsubWs = trackerWs.subscribe((msg) => this.handleWsMessage(msg));
    this.unsubWsOpen = trackerWs.onOpen(() => {
      if (!this.destroyed) {
        this.announceJoin();
      }
    });
    this.announceJoin();

    this.statsTimer = setInterval(() => {
      this.downloadSpeed = this.bytesDownWindow;
      this.uploadSpeed = this.bytesUpWindow;
      this.bytesDownWindow = 0;
      this.bytesUpWindow = 0;
      this.retryStaleRequests();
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
    const bfFrame = encodeBitfield(this.bitfield.bytes);
    for (const peer of this.peers.values()) {
      this.safeSend(peer, bfFrame);
    }
    // Resolve any pending waiters immediately
    for (const pieceIndex of Array.from(this.waiters.keys())) {
      void this.readPiecePlaintext(pieceIndex).then((plain) => {
        if (plain) this.resolveWaiters(pieceIndex, plain);
      });
    }
    this.emit();
  }

  setEncryption(ctx: EncryptionContext): void {
    this.encryption = ctx;
  }

  setSeedingEnabled(enabled: boolean): void {
    this.seedingEnabled = enabled;
    const announceSeeder = enabled && (Boolean(this.localFile) || this.bitfield.isComplete);
    trackerWs.send({ type: "update-role", videoId: this.videoId, isSeeder: announceSeeder });
    this.emit();
  }

  async clearOpfsCache(): Promise<void> {
    if (this.localFile) return;
    await this.opfs.clear();
    for (let i = 0; i < this.pieceCount; i++) {
      this.bitfield.clear(i);
    }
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
    const clean = text.trim().slice(0, 800);
    if (!clean) return;

    const msg: ChatMessage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      peerId: this.peerId,
      nickname: nickname.trim().slice(0, 32) || "Peer",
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

  private pushChatMessage(msg: ChatMessage): void {
    this.chatMessages = [...this.chatMessages.slice(-199), msg];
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
          const plain = await this.getPiece(i, true);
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

    // Fallback via Service Worker streaming download
    const url = `/stream/${encodeURIComponent(this.videoId)}?download=1`;
    const a = document.createElement("a");
    a.href = url;
    a.download = this.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /**
   * Reads an arbitrary byte range [start..end] (inclusive) for the Service Worker `<video>` stream.
   * Automatically prioritizes needed pieces and prefetches the next few pieces ahead.
   */
  async readRange(start: number, end: number): Promise<Uint8Array> {
    const clampedEnd = Math.min(end, this.fileSize - 1);
    const totalLen = clampedEnd - start + 1;
    if (totalLen <= 0) return new Uint8Array(0);

    // Fast path for local seeder: zero P2P wait, direct disk slice
    if (this.localFile) {
      const buf = await this.localFile.slice(start, clampedEnd + 1).arrayBuffer();
      return new Uint8Array(buf);
    }

    const firstPiece = Math.floor(start / this.pieceSize);
    const lastPiece = Math.floor(clampedEnd / this.pieceSize);

    // Trigger background prefetch of next 3 pieces so playback never stalls
    for (let p = lastPiece + 1; p <= Math.min(lastPiece + 3, this.pieceCount - 1); p++) {
      if (!this.bitfield.has(p)) {
        this.enqueuePiece(p, false);
      }
    }
    this.pumpRequests();

    const out = new Uint8Array(totalLen);
    let outOffset = 0;

    for (let p = firstPiece; p <= lastPiece; p++) {
      const piecePlain = await this.getPiece(p, true);
      const pieceStartByte = p * this.pieceSize;
      const sliceStart = Math.max(0, start - pieceStartByte);
      const sliceEnd = Math.min(piecePlain.byteLength, clampedEnd - pieceStartByte + 1);
      const slice = piecePlain.subarray(sliceStart, sliceEnd);
      out.set(slice, outOffset);
      outOffset += slice.byteLength;
    }

    return out;
  }

  private async getPiece(pieceIndex: number, highPriority: boolean): Promise<Uint8Array> {
    const local = await this.readPiecePlaintext(pieceIndex);
    if (local) return local;

    this.enqueuePiece(pieceIndex, highPriority);
    this.pumpRequests();

    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        const list = this.waiters.get(pieceIndex);
        if (list) {
          this.waiters.set(
            pieceIndex,
            list.filter((w) => w.resolve !== resolve),
          );
        }
        reject(new Error(`Timed out waiting for piece ${pieceIndex}`));
      }, 55_000);

      const list = this.waiters.get(pieceIndex) ?? [];
      list.push({ resolve, reject, timer });
      this.waiters.set(pieceIndex, list);
    });
  }

  private async readPiecePlaintext(pieceIndex: number): Promise<Uint8Array | null> {
    if (this.localFile) {
      const start = pieceIndex * this.pieceSize;
      const end = Math.min(start + this.pieceSize, this.fileSize);
      const buf = await this.localFile.slice(start, end).arrayBuffer();
      return new Uint8Array(buf);
    }

    if (!this.bitfield.has(pieceIndex)) return null;
    const wire = await this.opfs.readPiece(pieceIndex);
    if (!wire) {
      this.bitfield.clear(pieceIndex);
      return null;
    }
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
    if (!this.bitfield.has(pieceIndex)) return null;
    return this.opfs.readPiece(pieceIndex);
  }

  private enqueuePiece(pieceIndex: number, front: boolean): void {
    if (this.bitfield.has(pieceIndex) || this.requestedPieces.has(pieceIndex)) return;
    const existingIdx = this.priorityQueue.indexOf(pieceIndex);
    if (existingIdx !== -1) {
      if (front && existingIdx > 0) {
        this.priorityQueue.splice(existingIdx, 1);
        this.priorityQueue.unshift(pieceIndex);
      }
      return;
    }
    if (front) {
      this.priorityQueue.unshift(pieceIndex);
    } else {
      this.priorityQueue.push(pieceIndex);
    }
  }

  private pumpRequests(): void {
    if (this.destroyed || this.localFile) return;

    const openPeers = Array.from(this.peers.values()).filter(
      (p) => !p.closed && p.dc?.readyState === "open",
    );
    if (openPeers.length === 0) return;

    for (let i = 0; i < this.priorityQueue.length; ) {
      const pieceIndex = this.priorityQueue[i];
      if (this.bitfield.has(pieceIndex) || this.requestedPieces.has(pieceIndex)) {
        this.priorityQueue.splice(i, 1);
        continue;
      }

      // Pick the least busy peer that has this piece
      const candidate = openPeers
        .filter(
          (p) => p.bitfield.has(pieceIndex) && p.inFlightRequests.size < MAX_IN_FLIGHT_PER_PEER,
        )
        .sort((a, b) => a.inFlightRequests.size - b.inFlightRequests.size)[0];

      if (!candidate) {
        i++;
        continue;
      }

      this.priorityQueue.splice(i, 1);
      candidate.inFlightRequests.add(pieceIndex);
      this.requestedPieces.set(pieceIndex, { peerId: candidate.peerId, startedAt: Date.now() });
      this.safeSend(candidate, encodePieceControl(OpCode.REQUEST, pieceIndex));
    }
  }

  private retryStaleRequests(): void {
    const now = Date.now();
    for (const [pieceIndex, info] of this.requestedPieces.entries()) {
      if (now - info.startedAt > 12_000) {
        this.requestedPieces.delete(pieceIndex);
        const peer = this.peers.get(info.peerId);
        peer?.inFlightRequests.delete(pieceIndex);
        this.enqueuePiece(pieceIndex, true);
      }
    }
    this.pumpRequests();
  }

  private resolveWaiters(pieceIndex: number, plain: Uint8Array): void {
    const list = this.waiters.get(pieceIndex);
    if (!list) return;
    this.waiters.delete(pieceIndex);
    for (const w of list) {
      clearTimeout(w.timer);
      w.resolve(plain);
    }
  }

  private announceJoin(): void {
    const isSeeder = this.seedingEnabled && (Boolean(this.localFile) || this.bitfield.isComplete);
    trackerWs.send({
      type: "join-room",
      videoId: this.videoId,
      peerId: this.peerId,
      isSeeder,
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
        for (const p of msg.peers) {
          void this.ensurePeerConnection(p.peerId);
        }
        return;

      case "peer-joined":
        void this.ensurePeerConnection(msg.peer.peerId);
        return;

      case "peer-left":
        this.removePeer(msg.peerId);
        return;

      case "signal":
        void this.handleSignal(msg.fromPeerId, msg.data);
        return;
    }
  }

  private async ensurePeerConnection(remotePeerId: string): Promise<PeerConnectionEntry> {
    const existing = this.peers.get(remotePeerId);
    if (existing && !existing.closed) return existing;

    const iceServers = await fetchIceServers();
    const pc = new RTCPeerConnection({ iceServers });
    const entry: PeerConnectionEntry = {
      peerId: remotePeerId,
      pc,
      dc: null,
      bitfield: new Bitfield(this.pieceCount),
      inFlightRequests: new Set(),
      pendingIncoming: new Map(),
      closed: false,
    };
    this.peers.set(remotePeerId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        trackerWs.send({
          type: "signal",
          videoId: this.videoId,
          targetPeerId: remotePeerId,
          data: { kind: "ice", candidate: ev.candidate.toJSON() },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed" ||
        pc.connectionState === "disconnected"
      ) {
        this.removePeer(remotePeerId);
      }
    };

    const isInitiator = this.peerId < remotePeerId;
    if (isInitiator) {
      const dc = pc.createDataChannel("swarm", { ordered: true });
      this.setupDataChannel(entry, dc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      trackerWs.send({
        type: "signal",
        videoId: this.videoId,
        targetPeerId: remotePeerId,
        data: { kind: "offer", sdp: offer },
      });
    } else {
      pc.ondatachannel = (ev) => {
        this.setupDataChannel(entry, ev.channel);
      };
    }

    return entry;
  }

  private async handleSignal(fromPeerId: string, data: SignalPayload): Promise<void> {
    const entry = await this.ensurePeerConnection(fromPeerId);
    const { pc } = entry;

    try {
      if (data.kind === "offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        trackerWs.send({
          type: "signal",
          videoId: this.videoId,
          targetPeerId: fromPeerId,
          data: { kind: "answer", sdp: answer },
        });
      } else if (data.kind === "answer") {
        if (pc.signalingState === "have-local-offer") {
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        }
      } else if (data.kind === "ice" && data.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
    } catch {
      // ignore transient ICE/signaling race errors
    }
  }

  private setupDataChannel(entry: PeerConnectionEntry, dc: RTCDataChannel): void {
    entry.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 128 * 1024;

    dc.onopen = () => {
      this.safeSend(entry, encodeBitfield(this.bitfield.bytes));
      this.pumpRequests();
      this.emit();
    };

    dc.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        void this.handleSwarmBinary(entry, ev.data);
      }
    };

    dc.onclose = () => {
      this.removePeer(entry.peerId);
    };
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
        if (this.seedingEnabled) {
          void this.servePieceToPeer(entry, decoded.pieceIndex);
        }
        return;

      case OpCode.CANCEL:
        return;

      case OpCode.PIECE_FRAME:
        await this.handleIncomingPieceFrame(entry, decoded);
        return;

      case OpCode.CHAT:
        await this.handleIncomingChat(decoded.payload);
        return;
    }
  }

  private async servePieceToPeer(entry: PeerConnectionEntry, pieceIndex: number): Promise<void> {
    const dc = entry.dc;
    if (!dc || dc.readyState !== "open") return;

    const wireBytes = await this.readPieceWireBytes(pieceIndex);
    if (!wireBytes) return;

    const totalLen = wireBytes.byteLength;
    for (let offset = 0; offset < totalLen; offset += MAX_SUBFRAME_BYTES) {
      if (entry.closed || dc.readyState !== "open") return;

      // Backpressure to avoid saturating WebRTC SCTP buffer
      if (dc.bufferedAmount > 512 * 1024) {
        await new Promise<void>((resolve) => {
          const onLow = () => {
            dc.removeEventListener("bufferedamountlow", onLow);
            resolve();
          };
          dc.addEventListener("bufferedamountlow", onLow, { once: true });
          setTimeout(() => {
            dc.removeEventListener("bufferedamountlow", onLow);
            resolve();
          }, 500);
        });
      }

      const slice = wireBytes.subarray(offset, Math.min(offset + MAX_SUBFRAME_BYTES, totalLen));
      const frame = encodePieceFrame(pieceIndex, totalLen, offset, slice);
      this.safeSend(entry, frame);
      this.bytesUpWindow += slice.byteLength;
    }
  }

  private async handleIncomingPieceFrame(
    entry: PeerConnectionEntry,
    msg: Extract<ReturnType<typeof decodeSwarmMessage>, { op: typeof OpCode.PIECE_FRAME }>,
  ): Promise<void> {
    const { pieceIndex, totalLength, offset, chunk } = msg;
    if (pieceIndex >= this.pieceCount || totalLength > this.pieceSize + 1024) return;

    this.bytesDownWindow += chunk.byteLength;

    let acc = entry.pendingIncoming.get(pieceIndex);
    if (!acc || acc.totalLength !== totalLength) {
      acc = { totalLength, received: 0, buffer: new Uint8Array(totalLength) };
      entry.pendingIncoming.set(pieceIndex, acc);
    }

    if (offset + chunk.byteLength <= totalLength) {
      acc.buffer.set(chunk, offset);
      acc.received += chunk.byteLength;
    }

    if (acc.received < totalLength) return;

    entry.pendingIncoming.delete(pieceIndex);
    entry.inFlightRequests.delete(pieceIndex);
    this.requestedPieces.delete(pieceIndex);

    const wireBytes = acc.buffer;

    // Verify & decrypt if encrypted (AES-GCM tag guarantees authenticity)
    let plainBytes: Uint8Array;
    if (this.encryption) {
      try {
        plainBytes = await decryptPiece(
          this.encryption.key,
          this.encryption.salt,
          pieceIndex,
          wireBytes,
        );
      } catch {
        // Corrupted or wrong-key piece: re-queue from another peer
        this.enqueuePiece(pieceIndex, true);
        this.pumpRequests();
        return;
      }
    } else {
      plainBytes = wireBytes;
    }

    // Persist wire bytes to OPFS so we can immediately re-seed without RAM bloat
    await this.opfs.writePiece(pieceIndex, wireBytes);
    const newlyCompleted = this.bitfield.set(pieceIndex);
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

  private async handleIncomingChat(payload: string): Promise<void> {
    let rawJson: string | null = payload;
    if (this.encryption) {
      rawJson = await decryptChatText(this.encryption.key, payload);
      if (!rawJson) return;
    }

    try {
      const parsed = JSON.parse(rawJson) as ChatMessage;
      if (typeof parsed.text === "string" && typeof parsed.nickname === "string") {
        this.pushChatMessage({
          id: parsed.id || `${Date.now()}-${Math.random()}`,
          peerId: parsed.peerId || "peer",
          nickname: parsed.nickname.slice(0, 32),
          text: parsed.text.slice(0, 800),
          timestamp: parsed.timestamp || Date.now(),
          isSelf: false,
        });
      }
    } catch {
      // ignore malformed chat payload
    }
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

    for (const pieceIndex of entry.inFlightRequests) {
      this.requestedPieces.delete(pieceIndex);
      this.enqueuePiece(pieceIndex, true);
    }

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
    this.destroyed = true;
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.unsubWs?.();
    this.unsubWsOpen?.();
    trackerWs.send({ type: "leave-room", videoId: this.videoId });
    unregisterVideoStream(this.videoId);

    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
    for (const list of this.waiters.values()) {
      for (const w of list) {
        clearTimeout(w.timer);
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
