import { isBase64Url, isSafeId } from "../shared/ids";
import type { ClientWsMessage, SignalPayload } from "../shared/types";

const MAX_SDP_LENGTH = 32 * 1024;
const MAX_CANDIDATE_LENGTH = 2048;
const MAX_ROOM_TOKEN_LENGTH = 64;
const SDP_TYPES = new Set(["offer", "answer", "pranswer", "rollback"]);

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown, maxLength: number): value is string | undefined | null {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.length <= maxLength)
  );
}

function parseSdp(value: unknown): RTCSessionDescriptionInit | null {
  if (!isObject(value) || typeof value.type !== "string" || !SDP_TYPES.has(value.type)) return null;
  if (typeof value.sdp !== "string" || value.sdp.length > MAX_SDP_LENGTH) return null;
  return { type: value.type as RTCSdpType, sdp: value.sdp };
}

function parseCandidate(value: unknown): RTCIceCandidateInit | null {
  if (!isObject(value) || typeof value.candidate !== "string") return null;
  if (value.candidate.length > MAX_CANDIDATE_LENGTH) return null;
  const { sdpMid, sdpMLineIndex, usernameFragment } = value;
  if (!isOptionalString(sdpMid, 64) || !isOptionalString(usernameFragment, 256)) return null;
  if (sdpMLineIndex !== undefined && sdpMLineIndex !== null && typeof sdpMLineIndex !== "number") {
    return null;
  }
  return { candidate: value.candidate, sdpMid, sdpMLineIndex, usernameFragment };
}

/** Copies only the known fields, so the server never relays unknown data to other peers. */
function parseSignal(value: unknown): SignalPayload | null {
  if (!isObject(value)) return null;
  if (value.kind === "offer" || value.kind === "answer") {
    const sdp = parseSdp(value.sdp);
    return sdp ? { kind: value.kind, sdp } : null;
  }
  if (value.kind === "ice") {
    const candidate = parseCandidate(value.candidate);
    return candidate ? { kind: "ice", candidate } : null;
  }
  return null;
}

function parseJoinRoom(fields: Fields): ClientWsMessage | null {
  const { videoId, peerId, isSeeder, roomToken } = fields;
  if (!isSafeId(videoId) || !isSafeId(peerId) || typeof isSeeder !== "boolean") return null;
  if (roomToken !== undefined && !isBase64Url(roomToken, 1, MAX_ROOM_TOKEN_LENGTH)) return null;
  return { type: "join-room", videoId, peerId, isSeeder, roomToken };
}

function parseFields(fields: Fields): ClientWsMessage | null {
  switch (fields.type) {
    case "ping":
    case "subscribe-gallery":
    case "unsubscribe-gallery":
      return { type: fields.type };
    case "join-room":
      return parseJoinRoom(fields);
    case "update-role":
      return isSafeId(fields.videoId) && typeof fields.isSeeder === "boolean"
        ? { type: "update-role", videoId: fields.videoId, isSeeder: fields.isSeeder }
        : null;
    case "leave-room":
      return isSafeId(fields.videoId) ? { type: "leave-room", videoId: fields.videoId } : null;
    case "signal": {
      const data = parseSignal(fields.data);
      return data && isSafeId(fields.videoId) && isSafeId(fields.targetPeerId)
        ? { type: "signal", videoId: fields.videoId, targetPeerId: fields.targetPeerId, data }
        : null;
    }
    default:
      return null;
  }
}

/** Parses and validates one client message. Returns null for anything malformed. */
export function parseClientMessage(text: string): ClientWsMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? parseFields(value) : null;
  } catch {
    return null;
  }
}
