import type { IceConfigResponse } from "../../shared/types";

const RELAY_ONLY_KEY = "video.relayOnly";
/** TURN credentials are time-limited, so the config is fetched again after a while. */
const ICE_CONFIG_MAX_AGE_MS = 10 * 60 * 1000;
const FALLBACK_ICE_CONFIG: IceConfigResponse = {
  iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }],
  relayOnlyAllowed: false,
};

let cached: { config: IceConfigResponse; fetchedAt: number } | null = null;

export async function getIceConfig(): Promise<IceConfigResponse> {
  if (cached && Date.now() - cached.fetchedAt < ICE_CONFIG_MAX_AGE_MS) return cached.config;
  try {
    const res = await fetch("/api/ice-config");
    if (!res.ok) return cached?.config ?? FALLBACK_ICE_CONFIG;
    const config = (await res.json()) as IceConfigResponse;
    cached = { config, fetchedAt: Date.now() };
    return config;
  } catch {
    return cached?.config ?? FALLBACK_ICE_CONFIG;
  }
}

/** "Relay only" sends all traffic through TURN, so other peers see the relay address, not yours. */
export function isRelayOnlyPreferred(): boolean {
  try {
    return localStorage.getItem(RELAY_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

export function setRelayOnlyPreferred(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(RELAY_ONLY_KEY, "1");
    else localStorage.removeItem(RELAY_ONLY_KEY);
  } catch {
    // Storage blocked: the choice lasts only until reload.
  }
}

export async function createPeerConnectionConfig(): Promise<RTCConfiguration> {
  const { iceServers, relayOnlyAllowed } = await getIceConfig();
  const relayOnly = relayOnlyAllowed && isRelayOnlyPreferred();
  return { iceServers, iceTransportPolicy: relayOnly ? "relay" : "all" };
}
