import { listSeedRecords } from "./seed-store";

/** Well inside the server's owner period, so an open tab always keeps its videos alive. */
const HEARTBEAT_INTERVAL_MS = 12 * 60 * 60 * 1000;

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

/** Tells the server that the owner of a video is still active. Errors are ignored. */
async function pingOwnedVideo(videoId: string, ownerToken: string): Promise<void> {
  try {
    await fetch(`/api/videos/${encodeURIComponent(videoId)}/owner-ping`, {
      method: "POST",
      headers: { "x-owner-token": ownerToken },
    });
  } catch {
    // Offline: the next heartbeat tries again.
  }
}

async function pingAllOwnedVideos(): Promise<void> {
  const seeds = await listSeedRecords().catch(() => []);
  await Promise.all(
    seeds.flatMap((seed) =>
      seed.ownerToken ? [pingOwnedVideo(seed.videoId, seed.ownerToken)] : [],
    ),
  );
}

/**
 * Pings every video this browser owns now and then every 12 hours.
 * The server deletes a video when its owner shows no sign of life for 90 days.
 */
export function startOwnerHeartbeat(): void {
  if (heartbeatTimer) return;
  void pingAllOwnedVideos();
  heartbeatTimer = setInterval(() => void pingAllOwnedVideos(), HEARTBEAT_INTERVAL_MS);
}
