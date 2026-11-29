import { createHmac, randomBytes } from "node:crypto";
import type { IceConfigResponse } from "../shared/types";
import type { TurnConfig } from "./config";

const STUN_URLS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun.cloudflare.com:3478",
];

/**
 * TURN REST API credentials (draft-uberti-behave-turn-rest, coturn `use-auth-secret`):
 * the user name holds the expiry time, the password is an HMAC of it with the shared secret.
 * They stop working after `ttlSeconds`, so a leaked pair has a short life.
 */
export function createTimeLimitedTurnCredentials(
  secret: string,
  ttlSeconds: number,
  now = Date.now(),
): { username: string; credential: string } {
  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const username = `${expiresAt}:${randomBytes(6).toString("hex")}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return { username, credential };
}

function turnServer(turn: TurnConfig, now: number): RTCIceServer | null {
  if (turn.secret) {
    return {
      urls: turn.urls,
      ...createTimeLimitedTurnCredentials(turn.secret, turn.ttlSeconds, now),
    };
  }
  if (turn.username && turn.credential) {
    return { urls: turn.urls, username: turn.username, credential: turn.credential };
  }
  return null;
}

export function buildIceConfig(turn: TurnConfig | null, now = Date.now()): IceConfigResponse {
  const iceServers: RTCIceServer[] = [{ urls: STUN_URLS }];
  const relay = turn ? turnServer(turn, now) : null;
  if (relay) iceServers.push(relay);
  return { iceServers, relayOnlyAllowed: relay !== null && turn?.relayOnlyMode === true };
}

export function warnAboutStaticTurnCredentials(turn: TurnConfig | null): void {
  if (turn && !turn.secret && turn.username) {
    console.warn(
      "[turn] TURN_USERNAME / TURN_CREDENTIAL are static and public. Set TURN_SECRET for time-limited credentials.",
    );
  }
}
