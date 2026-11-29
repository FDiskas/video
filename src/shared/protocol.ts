/**
 * Binary WebRTC DataChannel Swarm Protocol.
 *
 * All messages start with a 1-byte opcode so both control messages and high-throughput
 * piece sub-frames share a single ordered/unordered DataChannel with minimal overhead.
 *
 * Sub-frames keep individual SCTP messages <= 16 KB so Chrome, Firefox, and Safari
 * never hit maxMessageSize limits.
 */

export const MAX_SUBFRAME_BYTES = 16 * 1024; // 16 KB safe across all WebRTC stacks

export const OpCode = {
  BITFIELD: 1, // [1B op][...bitfield bytes]
  HAVE: 2, // [1B op][4B pieceIndex]
  REQUEST: 3, // [1B op][4B pieceIndex][1B urgent flag, optional]
  /** From the requester: stop sending. From the sender: this piece will not come. */
  CANCEL: 4, // [1B op][4B pieceIndex]
  PIECE_FRAME: 5, // [1B op][4B pieceIndex][4B totalLen][4B offset][...payload bytes]
  CHAT: 6, // [1B op][...utf8 JSON or encrypted payload]
} as const;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeBitfield(bits: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + bits.byteLength);
  out[0] = OpCode.BITFIELD;
  out.set(bits, 1);
  return out;
}

const PIECE_CONTROL_BYTES = 5;
const URGENT_FLAG = 1;

export function encodePieceControl(
  op: typeof OpCode.HAVE | typeof OpCode.CANCEL,
  pieceIndex: number,
): Uint8Array {
  const out = new Uint8Array(PIECE_CONTROL_BYTES);
  const view = new DataView(out.buffer);
  view.setUint8(0, op);
  view.setUint32(1, pieceIndex, false);
  return out;
}

/** The urgent flag is a trailing byte, so an older peer reads the request and ignores the flag. */
export function encodePieceRequest(pieceIndex: number, urgent: boolean): Uint8Array {
  const out = new Uint8Array(PIECE_CONTROL_BYTES + 1);
  const view = new DataView(out.buffer);
  view.setUint8(0, OpCode.REQUEST);
  view.setUint32(1, pieceIndex, false);
  view.setUint8(PIECE_CONTROL_BYTES, urgent ? URGENT_FLAG : 0);
  return out;
}

export function encodePieceFrame(
  pieceIndex: number,
  totalLength: number,
  offset: number,
  chunk: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(13 + chunk.byteLength);
  const view = new DataView(out.buffer);
  view.setUint8(0, OpCode.PIECE_FRAME);
  view.setUint32(1, pieceIndex, false);
  view.setUint32(5, totalLength, false);
  view.setUint32(9, offset, false);
  out.set(chunk, 13);
  return out;
}

export function encodeChatFrame(payload: string): Uint8Array {
  const bytes = textEncoder.encode(payload);
  const out = new Uint8Array(1 + bytes.byteLength);
  out[0] = OpCode.CHAT;
  out.set(bytes, 1);
  return out;
}

export type DecodedSwarmMessage =
  | { op: typeof OpCode.BITFIELD; bitfield: Uint8Array }
  | { op: typeof OpCode.HAVE; pieceIndex: number }
  | { op: typeof OpCode.REQUEST; pieceIndex: number; urgent: boolean }
  | { op: typeof OpCode.CANCEL; pieceIndex: number }
  | {
      op: typeof OpCode.PIECE_FRAME;
      pieceIndex: number;
      totalLength: number;
      offset: number;
      chunk: Uint8Array;
    }
  | { op: typeof OpCode.CHAT; payload: string };

export function decodeSwarmMessage(data: ArrayBuffer | Uint8Array): DecodedSwarmMessage | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 1) return null;

  const op = bytes[0];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  switch (op) {
    case OpCode.BITFIELD:
      return { op, bitfield: bytes.slice(1) };
    case OpCode.HAVE:
    case OpCode.CANCEL:
      if (bytes.byteLength < PIECE_CONTROL_BYTES) return null;
      return { op, pieceIndex: view.getUint32(1, false) };
    case OpCode.REQUEST:
      if (bytes.byteLength < PIECE_CONTROL_BYTES) return null;
      return {
        op,
        pieceIndex: view.getUint32(1, false),
        urgent: bytes[PIECE_CONTROL_BYTES] === URGENT_FLAG,
      };
    case OpCode.PIECE_FRAME:
      if (bytes.byteLength < 13) return null;
      return {
        op,
        pieceIndex: view.getUint32(1, false),
        totalLength: view.getUint32(5, false),
        offset: view.getUint32(9, false),
        chunk: bytes.subarray(13),
      };
    case OpCode.CHAT:
      return { op, payload: textDecoder.decode(bytes.subarray(1)) };
    default:
      return null;
  }
}

export class Bitfield {
  readonly bytes: Uint8Array;
  readonly pieceCount: number;
  private count = 0;

  constructor(pieceCount: number, existing?: Uint8Array) {
    this.pieceCount = pieceCount;
    const byteLen = Math.ceil(pieceCount / 8);
    this.bytes = new Uint8Array(byteLen);
    if (existing) {
      this.bytes.set(existing.subarray(0, byteLen));
      this.recount();
    }
  }

  static full(pieceCount: number): Bitfield {
    const bf = new Bitfield(pieceCount);
    for (let i = 0; i < pieceCount; i++) {
      bf.set(i);
    }
    return bf;
  }

  has(index: number): boolean {
    if (index < 0 || index >= this.pieceCount) return false;
    return (this.bytes[index >> 3] & (1 << (7 - (index & 7)))) !== 0;
  }

  set(index: number): boolean {
    if (index < 0 || index >= this.pieceCount) return false;
    const mask = 1 << (7 - (index & 7));
    const byteIdx = index >> 3;
    if ((this.bytes[byteIdx] & mask) === 0) {
      this.bytes[byteIdx] |= mask;
      this.count++;
      return true;
    }
    return false;
  }

  clear(index: number): void {
    if (index < 0 || index >= this.pieceCount) return;
    const mask = 1 << (7 - (index & 7));
    const byteIdx = index >> 3;
    if ((this.bytes[byteIdx] & mask) !== 0) {
      this.bytes[byteIdx] &= ~mask;
      this.count--;
    }
  }

  get completedCount(): number {
    return this.count;
  }

  get isComplete(): boolean {
    return this.pieceCount > 0 && this.count >= this.pieceCount;
  }

  private recount(): void {
    let total = 0;
    for (let i = 0; i < this.pieceCount; i++) {
      if (this.has(i)) total++;
    }
    this.count = total;
  }
}
