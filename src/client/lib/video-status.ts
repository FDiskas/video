import type { GoneVideoResponse, VideoRemoval } from "../../shared/types";

/**
 * "expired": the server deleted the video because nobody seeded it or its owner was away.
 * "removed": the administrator removed the video; `removal` holds the decision.
 * "missing": the server does not know the video (the owner deleted it).
 * "unknown": the server did not answer, so nothing may be deleted.
 */
export type VideoStatus =
  | { kind: "active" }
  | { kind: "expired" }
  | { kind: "removed"; removal: VideoRemoval }
  | { kind: "missing" }
  | { kind: "unknown" };

const HTTP_GONE = 410;
const HTTP_NOT_FOUND = 404;

/** Reads the moderator decision from a 410 answer; null for expiry or a broken body. */
export async function readRemoval(res: Response): Promise<VideoRemoval | null> {
  if (res.status !== HTTP_GONE) return null;
  try {
    const body = (await res.json()) as GoneVideoResponse;
    return body.removal ?? null;
  } catch {
    return null;
  }
}

async function statusOf(res: Response): Promise<VideoStatus> {
  if (res.ok) return { kind: "active" };
  if (res.status === HTTP_NOT_FOUND) return { kind: "missing" };
  if (res.status !== HTTP_GONE) return { kind: "unknown" };
  const removal = await readRemoval(res);
  return removal ? { kind: "removed", removal } : { kind: "expired" };
}

export async function fetchVideoStatus(videoId: string): Promise<VideoStatus> {
  try {
    return await statusOf(await fetch(`/api/videos/${encodeURIComponent(videoId)}`));
  } catch {
    return { kind: "unknown" };
  }
}
