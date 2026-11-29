/**
 * "expired": the server deleted the video because nobody seeded it.
 * "missing": the server does not know the video (the owner deleted it).
 * "unknown": the server did not answer, so nothing may be deleted.
 */
export type VideoStatus = "active" | "expired" | "missing" | "unknown";

const STATUS_BY_HTTP_CODE: Readonly<Record<number, VideoStatus>> = {
  200: "active",
  404: "missing",
  410: "expired",
};

export async function fetchVideoStatus(videoId: string): Promise<VideoStatus> {
  try {
    const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`);
    return STATUS_BY_HTTP_CODE[res.status] ?? "unknown";
  } catch {
    return "unknown";
  }
}
