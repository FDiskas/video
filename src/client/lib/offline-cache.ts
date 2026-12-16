import { DATA_CACHE, MEDIA_CACHE, offlineVideoUrls } from "../../shared/app-shell";

/** Deletes what the Service Worker saved for offline use about one video. */
export async function removeVideoFromOfflineCache(videoId: string): Promise<void> {
  if (typeof caches === "undefined") return;
  const [data, media] = await Promise.all([caches.open(DATA_CACHE), caches.open(MEDIA_CACHE)]);
  await Promise.all(
    offlineVideoUrls(videoId).flatMap((url) => [data.delete(url), media.delete(url)]),
  );
}
